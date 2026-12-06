import * as path from 'node:path';
import { evaluateDocContentStatus, inspectWorkspaceDocHealth } from '../docs/docHealth';
import { formatDocStructureWarnings } from '../docs/docSchemas';
import { readBoundedWorkspaceFile, readFileIfExists } from '../fs/fsHelpers';
import { GitClient } from '../git/gitClient';
import { SnapshotManager } from '../git/snapshotManager';
import {
  countSourceLines,
  DEFAULT_OVERSIZED_FILE_LINES,
  formatOversizedFilesSummary,
  isSourceCodeFile,
  type OversizedFileFinding,
} from '../hygiene/codeHygiene';
import { analyzeDocument, isSupportedRadarFile } from '../radar/analyzer';
import {
  DEFAULT_AUTOSNAPSHOT_COOLDOWN_MS,
  DEFAULT_REMINDER_COOLDOWN_MS,
  withCooldownSlot,
} from './hookCooldown';
import { isDestructiveShellCommand } from './shellCommandGuard';
import { recordActiveWorkspace, resolvePluginDataDir } from './workspaceStore';

export interface CommonHookInput {
  conversationId?: string;
  workspacePaths?: string[];
  cwd?: string;
  hookEventName?: string;
  lastUserInput?: string;
}

export interface ToolCallArgs {
  CommandLine?: string;
  commandLine?: string;
  command?: string;
  Path?: string;
  TargetFile?: string;
  path?: string;
  filePath?: string;
  file_path?: string;
  [key: string]: string | number | boolean | null | undefined | object;
}

export interface PreToolUseInput extends CommonHookInput {
  toolCall?: { id?: string; name?: string; args?: ToolCallArgs };
  stepIdx?: number;
}

export interface PreToolUseOutput {
  decision: 'allow' | 'deny' | 'ask' | 'force_ask';
  reason?: string;
}

export interface SessionStartOutput {
  injectSteps?: Array<{ systemMessage: { systemMessage: string } }>;
}

export interface StopInput extends CommonHookInput {
  executionNum?: number;
  terminationReason?: string;
  error?: string;
  fullyIdle?: boolean;
  continuationActive?: boolean;
}

export interface StopOutput {
  decision: 'allow' | 'continue';
  reason?: string;
}

const FILE_MUTATION_TOOLS = new Set([
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
]);

const CONFIG_ROOT_FILENAMES = new Set([
  '.gitignore',
  '.editorconfig',
  '.env.example',
  '.prettierrc',
  '.prettierignore',
  'lefthook.yml',
  '.lefthook.yml',
  'package.json',
  'tsconfig.json',
  'pyproject.toml',
  'requirements.txt',
  'go.mod',
  'Cargo.toml',
  'composer.json',
  'pubspec.yaml',
]);

const MAX_STOP_INSPECTED_FILES = 20;
const MAX_STOP_RADAR_FILE_BYTES = 512 * 1024;

/**
 * Resolves the active workspace directory from an Antigravity hook stdin payload.
 */
export function resolveWorkspaceDir(input: CommonHookInput): string {
  if (typeof input.cwd === 'string' && input.cwd.trim().length > 0) return input.cwd;
  const firstWorkspace = input.workspacePaths?.[0];
  if (typeof firstWorkspace === 'string' && firstWorkspace.trim().length > 0) return firstWorkspace;
  return process.cwd();
}

async function persistHookWorkspace(
  input: CommonHookInput,
  workspaceRoot: string,
  dataDir?: string,
): Promise<void> {
  const hasCwd = typeof input.cwd === 'string' && input.cwd.trim().length > 0;
  const firstWs = input.workspacePaths?.[0];
  if (!hasCwd && !(typeof firstWs === 'string' && firstWs.trim().length > 0)) return;
  try {
    const targetDataDir = dataDir ?? resolvePluginDataDir([], process.env);
    await recordActiveWorkspace(targetDataDir, workspaceRoot, {
      pluginRoot: process.env.PLUGIN_ROOT,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[VibeGuard] Failed to persist active workspace: ${msg}\n`);
  }
}

/**
 * Returns `true` when `filePath` is documentation, rules, or project scaffolding
 * (exempt from the "PRD.md missing" PreToolUse reminder).
 * Returns `false` for empty/missing paths so guards fail safe rather than silently skipping.
 */
export function isDocumentationOrConfigPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').trim();
  if (normalized.length === 0) return false;
  const baseName = path.posix.basename(normalized);
  if (baseName.toLowerCase().endsWith('.md') || CONFIG_ROOT_FILENAMES.has(baseName)) return true;
  return ['.agents/', '.antigravity/', '.vscode/', '.github/'].some(
    (dir) => normalized.startsWith(dir) || normalized.includes(`/${dir}`),
  );
}

/**
 * Handles Antigravity `SessionStart` hook: injects deterministic workspace state & workflow guidance.
 */
export async function handleSessionStart(
  input: CommonHookInput,
  options?: { dataDir?: string },
): Promise<SessionStartOutput> {
  const workspaceRoot = resolveWorkspaceDir(input);
  await persistHookWorkspace(input, workspaceRoot, options?.dataDir);
  const health = await inspectWorkspaceDocHealth(workspaceRoot);

  const trackedDocs = ['PRD.md', 'ARCHITECTURE.md', 'README.md', 'AGENTS.md'] as const;
  const stackNames = health.stacks.all.map((s) => s.displayName).join(', ');
  const missingDocs = trackedDocs.filter((name) => health.docs[name].status === 'missing');
  const skeletonDocs = trackedDocs.filter((name) => health.docs[name].status === 'skeleton');

  const lines: string[] = [
    `[VibeGuard] Workspace phase: ${health.phase} | Stack(s): ${stackNames} | Git: ${health.isGitRepo ? 'active' : 'not initialized'}`,
  ];

  const planLabel = health.activePlanPath ? `Plan (${health.activePlanPath})` : 'PRD.md';
  if (health.prdProgress.total > 0) {
    const nextSuffix = health.prdProgress.nextTask
      ? ` — Next task: "${health.prdProgress.nextTask}"`
      : '';
    lines.push(
      `${planLabel} progress: ${health.prdProgress.done}/${health.prdProgress.total} (${health.prdProgress.percent}%)${nextSuffix}`,
    );
  } else if (health.activePlanPath) {
    lines.push(`Active plan: ${health.activePlanPath} (no checklist items yet)`);
  }
  if (missingDocs.length > 0) lines.push(`Missing docs: ${missingDocs.join(', ')}`);
  if (skeletonDocs.length > 0) lines.push(`Skeleton docs (unfilled): ${skeletonDocs.join(', ')}`);

  if ((health.structureWarningsCount ?? 0) > 0) {
    const entries: Array<{ file: string; warnings: readonly string[] }> = trackedDocs
      .map((name) => ({ file: name, warnings: health.docs[name].structureWarnings ?? [] }))
      .filter((entry) => entry.warnings.length > 0);
    if (health.activePlanPath && (health.activePlanWarnings?.length ?? 0) > 0) {
      entries.push({ file: health.activePlanPath, warnings: health.activePlanWarnings ?? [] });
    }
    const summary = formatDocStructureWarnings(entries);
    if (summary)
      lines.push(`Doc structure warnings (${health.structureWarningsCount}): ${summary}`);
  }

  const oversizedFiles = health.codeHygiene?.oversizedFiles ?? [];
  if (oversizedFiles.length > 0) {
    const summary = formatOversizedFilesSummary(oversizedFiles);
    if (summary) {
      lines.push(
        `Code hygiene: ${oversizedFiles.length} oversized source file(s) (>${health.codeHygiene?.thresholdLines ?? DEFAULT_OVERSIZED_FILE_LINES} LOC): ${summary} — prefer modular splits and dead-code checks when editing them.`,
      );
    }
  }

  if (health.phase === 'needs-setup') {
    const missingBaseline = [
      !health.isGitRepo ? 'Git' : null,
      !health.hasEditorConfig ? '.editorconfig' : null,
      !health.hasLefthook ? 'lefthook.yml' : null,
    ].filter((item): item is string => item !== null);
    if (missingBaseline.length > 0) {
      lines.push(`Missing setup baseline: ${missingBaseline.join(', ')}`);
    }
  }

  if (health.phase === 'empty-folder' || health.phase === 'needs-kickoff') {
    lines.push(
      'Guidance: If the user starts with a broad or vague idea, use the `vibeguard-kickoff` skill to frame PRD.md, ARCHITECTURE.md, README.md, and AGENTS.md before writing application code.',
    );
  } else if (
    health.phase === 'ready-for-release' ||
    (health.prdProgress.total > 0 && health.prdProgress.done >= health.prdProgress.total)
  ) {
    lines.push(
      `Guidance: ${planLabel} is 100% complete. Stay in maintenance mode or use \`/plan\` to create a new plan under \`docs/plan/\` before building major new features.`,
    );
  } else if (health.phase === 'needs-setup') {
    lines.push(
      'Guidance: Run VibeGuard Setup Guard (via the Cockpit or vibeguard-milestone) to initialize the missing workspace baseline before scaling up.',
    );
  } else {
    lines.push(
      'Guidance: Use `/plan` (and the `vibeguard-milestone` skill) before implementing the next milestone, and keep your active plan (`docs/plan/` or `PRD.md`) checkboxes updated.',
    );
  }

  return { injectSteps: [{ systemMessage: { systemMessage: lines.join('\n') } }] };
}

async function runCooldownGuard(params: {
  label: string;
  stateFilePath: string;
  workspaceRoot: string;
  cooldownMs: number;
  now: number;
  action: () => Promise<{ committed: boolean; result: string | null }>;
}): Promise<string | null> {
  try {
    return await withCooldownSlot<string | null>({
      stateFilePath: params.stateFilePath,
      workspaceRoot: params.workspaceRoot,
      cooldownMs: params.cooldownMs,
      now: params.now,
      skippedResult: null,
      action: params.action,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[VibeGuard] ${params.label} skipped: ${msg}\n`);
    return null;
  }
}

async function checkDefaultBranchReminder(
  workspaceRoot: string,
  cooldownMs: number,
  stateFilePath: string,
  now: number,
): Promise<string | null> {
  return runCooldownGuard({
    label: 'Branch check',
    stateFilePath,
    workspaceRoot,
    cooldownMs,
    now,
    action: async () => {
      const git = new GitClient(workspaceRoot);
      if (!(await git.isRepository()) || !(await git.hasRemoteOrigin())) {
        return { committed: false, result: null };
      }
      const branch = await git.getCurrentBranch();
      if (branch !== 'main' && branch !== 'master') {
        return { committed: false, result: null };
      }
      return {
        committed: true,
        result: `VibeGuard: You are editing application code directly on \`${branch}\` while remote \`origin\` is configured. Consider creating a feature branch (e.g. \`feat/...\` via the \`vibeguard-git-flow\` skill), or approve to continue on \`${branch}\`.`,
      };
    },
  });
}

/**
 * Handles Antigravity `PreToolUse` hook:
 * - Guards destructive shell commands (`force_ask`)
 * - Triggers cooldown-gated isolated Auto-Snapshot before code edits
 * - Reminds non-blockingly (`ask`, 1h cooldown) if writing code without a `PRD.md`
 * - Reminds gently (`ask`, 1h cooldown) if editing code on `main`/`master` with `origin`
 */
export async function handlePreToolUse(
  input: PreToolUseInput,
  options?: {
    autoSnapshotCooldownMs?: number;
    prdReminderCooldownMs?: number;
    branchReminderCooldownMs?: number;
    stateFilePath?: string;
    prdStateFilePath?: string;
    branchStateFilePath?: string;
    now?: number;
    dataDir?: string;
  },
): Promise<PreToolUseOutput> {
  const toolName = input.toolCall?.name ?? '';
  const args = input.toolCall?.args ?? {};
  const workspaceRoot = resolveWorkspaceDir(input);
  const resolvedDataDir = options?.dataDir ?? resolvePluginDataDir([], process.env);
  await persistHookWorkspace(input, workspaceRoot, resolvedDataDir);

  if (toolName === 'run_command') {
    const cmdLine = String(args.CommandLine ?? args.commandLine ?? args.command ?? '');
    const destructiveReason = isDestructiveShellCommand(cmdLine);
    if (destructiveReason) {
      return { decision: 'force_ask', reason: destructiveReason };
    }
    return { decision: 'allow' };
  }

  if (FILE_MUTATION_TOOLS.has(toolName)) {
    const targetPath = String(
      args.Path ?? args.TargetFile ?? args.path ?? args.filePath ?? args.file_path ?? '',
    );
    if (!isDocumentationOrConfigPath(targetPath)) {
      const now = options?.now ?? Date.now();
      await runCooldownGuard({
        label: 'Auto-snapshot',
        stateFilePath:
          options?.stateFilePath ?? path.join(resolvedDataDir, 'vibeguard-autosnap-state.json'),
        workspaceRoot,
        cooldownMs: options?.autoSnapshotCooldownMs ?? DEFAULT_AUTOSNAPSHOT_COOLDOWN_MS,
        now,
        action: async () => {
          const git = new GitClient(workspaceRoot);
          if (!(await git.isRepository()) || (await git.getDirtyFiles()).length === 0) {
            return { committed: false, result: null };
          }
          const snapshots = new SnapshotManager(git);
          const created = await snapshots.createSnapshot('auto');
          if (!created) return { committed: false, result: null };
          await snapshots.pruneAutoSnapshots(20);
          return { committed: true, result: null };
        },
      });

      const prdContent = await readFileIfExists(path.join(workspaceRoot, 'PRD.md'));
      if (evaluateDocContentStatus(prdContent) === 'missing') {
        const prdWarning = await runCooldownGuard({
          label: 'PRD reminder check',
          stateFilePath:
            options?.prdStateFilePath ??
            path.join(resolvedDataDir, 'vibeguard-prd-reminder-state.json'),
          workspaceRoot,
          cooldownMs: options?.prdReminderCooldownMs ?? DEFAULT_REMINDER_COOLDOWN_MS,
          now,
          action: async () => ({
            committed: true,
            result:
              'VibeGuard: No PRD.md found in this project yet. Run the `vibeguard-kickoff` skill to frame PRD.md and ARCHITECTURE.md first, or approve to proceed directly.',
          }),
        });
        if (prdWarning) return { decision: 'ask', reason: prdWarning };
      }

      const branchCooldownMs = options?.branchReminderCooldownMs ?? DEFAULT_REMINDER_COOLDOWN_MS;
      const branchStateFile =
        options?.branchStateFilePath ??
        path.join(resolvedDataDir, 'vibeguard-branch-reminder-state.json');
      const branchWarning = await checkDefaultBranchReminder(
        workspaceRoot,
        branchCooldownMs,
        branchStateFile,
        now,
      );
      if (branchWarning) return { decision: 'ask', reason: branchWarning };
    }
  }

  return { decision: 'allow' };
}

/**
 * Handles Antigravity `Stop` hook (max 1 gentle continuation):
 * Reminds the agent to verify checks, fix Radar/Hygiene findings, and update
 * the active plan (`docs/plan/` or `PRD.md`) if source code changed without touching it.
 * Strictly prevents infinite loops.
 */
export async function handleStop(
  input: StopInput,
  options?: { dataDir?: string },
): Promise<StopOutput> {
  const workspaceRoot = resolveWorkspaceDir(input);
  await persistHookWorkspace(input, workspaceRoot, options?.dataDir);

  if (
    input.continuationActive === true ||
    (typeof input.executionNum === 'number' && input.executionNum > 0) ||
    (input.terminationReason && input.terminationReason !== 'NO_TOOL_CALL') ||
    input.fullyIdle === false ||
    (typeof input.error === 'string' && input.error.trim().length > 0)
  ) {
    return { decision: 'allow' };
  }

  const git = new GitClient(workspaceRoot);
  if (!(await git.isRepository())) return { decision: 'allow' };

  const dirtyFiles = await git.getDirtyFiles();
  if (dirtyFiles.length === 0) return { decision: 'allow' };

  const radarSamples: string[] = [];
  let radarTotal = 0;
  const oversizedDirty: OversizedFileFinding[] = [];
  for (const relPath of dirtyFiles.slice(0, MAX_STOP_INSPECTED_FILES)) {
    const normalizedRel = relPath.replace(/\\/g, '/');
    const isTestOrFixture =
      /\.(test|spec)\.[cm]?[jt]sx?$/i.test(normalizedRel) ||
      /(^|\/)fixtures\//i.test(normalizedRel);
    const checkRadar = isSupportedRadarFile(normalizedRel) && !isTestOrFixture;
    const checkHygiene = isSourceCodeFile(normalizedRel);
    if (!checkRadar && !checkHygiene) continue;
    try {
      const content = await readBoundedWorkspaceFile(
        workspaceRoot,
        relPath,
        MAX_STOP_RADAR_FILE_BYTES,
      );
      if (content === null) continue;
      if (checkRadar) {
        const findings = await analyzeDocument(relPath, content);
        for (const finding of findings) {
          radarTotal += 1;
          if (radarSamples.length < 3) {
            radarSamples.push(
              `${relPath}:${finding.range.start.line + 1} [${finding.severity}] ${finding.ruleId}`,
            );
          }
        }
      }
      if (checkHygiene) {
        const lineCount = countSourceLines(content);
        if (lineCount > DEFAULT_OVERSIZED_FILE_LINES)
          oversizedDirty.push({ filePath: normalizedRel, lineCount });
      }
    } catch {
      // Ignore unreadable, symlinked, or deleted dirty paths in Stop hook
    }
  }

  const reminders: string[] = [];
  if (radarTotal > 0) {
    reminders.push(
      `VibeGuard Radar Stop Check: Found ${radarTotal} issue(s) in modified files (${radarSamples.join('; ')}). Review or fix before concluding.`,
    );
  }
  if (oversizedDirty.length > 0) {
    oversizedDirty.sort(
      (a, b) => b.lineCount - a.lineCount || a.filePath.localeCompare(b.filePath),
    );
    const summary = formatOversizedFilesSummary(oversizedDirty);
    if (summary) {
      reminders.push(
        `VibeGuard Hygiene Stop Check: Modified source file(s) exceed ${DEFAULT_OVERSIZED_FILE_LINES} LOC (${summary}). Consider splitting responsibilities and running dead-code/unused-export checks before concluding.`,
      );
    }
  }

  const hasCodeChanges = dirtyFiles.some((file) => !isDocumentationOrConfigPath(file));
  const planOrPrdTouched = dirtyFiles.some((file) => {
    const normalized = file.replace(/\\/g, '/');
    return (
      path.posix.basename(normalized) === 'PRD.md' || /(?:^|\/)docs\/plan\/.*\.md$/.test(normalized)
    );
  });
  if (hasCodeChanges && !planOrPrdTouched) {
    const health = await inspectWorkspaceDocHealth(workspaceRoot, {
      checkBrokenPaths: false,
      checkCodeHygiene: false,
    });
    if (
      (health.docs['PRD.md'].status === 'ready' || health.activePlanPath !== null) &&
      health.prdProgress.total > 0 &&
      health.prdProgress.done < health.prdProgress.total
    ) {
      const targetDoc = health.activePlanPath ?? 'PRD.md';
      reminders.push(
        `VibeGuard Stop Check: Source files were modified. Before concluding, confirm relevant lint/typecheck/tests passed and update completed checkboxes in ${targetDoc} (plus README.md and AGENTS.md if needed).`,
      );
    }
  }

  return reminders.length > 0
    ? { decision: 'continue', reason: reminders.join(' ') }
    : { decision: 'allow' };
}
