import * as path from 'node:path';
import { inspectWorkspaceDocHealth } from '../docs/docHealth';
import { formatDocStructureWarnings } from '../docs/docSchemas';
import {
  atomicWriteFile,
  readBoundedWorkspaceFile,
  readFileIfExists,
  withFileLock,
} from '../fs/fsHelpers';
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
  [key: string]: string | number | boolean | null | undefined | object;
}

export interface PreToolUseInput extends CommonHookInput {
  toolCall?: {
    id?: string;
    name?: string;
    args?: ToolCallArgs;
  };
  stepIdx?: number;
}

export interface PreToolUseOutput {
  decision: 'allow' | 'deny' | 'ask' | 'force_ask';
  reason?: string;
}

export interface SessionStartOutput {
  injectSteps?: Array<{
    systemMessage: {
      systemMessage: string;
    };
  }>;
}

export interface StopInput extends CommonHookInput {
  executionNum?: number;
  terminationReason?: string;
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

const DEFAULT_COOLDOWN_MS = 120_000;
const DEFAULT_BRANCH_REMINDER_COOLDOWN_MS = 3_600_000;

/**
 * Resolves the active workspace directory from an Antigravity hook stdin payload.
 */
export function resolveWorkspaceDir(input: CommonHookInput): string {
  if (typeof input.cwd === 'string' && input.cwd.trim().length > 0) {
    return input.cwd;
  }
  const firstWorkspace = input.workspacePaths?.[0];
  if (typeof firstWorkspace === 'string' && firstWorkspace.trim().length > 0) {
    return firstWorkspace;
  }
  return process.cwd();
}

function hasExplicitWorkspace(input: CommonHookInput): boolean {
  const hasCwd = typeof input.cwd === 'string' && input.cwd.trim().length > 0;
  const firstWorkspace = input.workspacePaths?.[0];
  const hasWsPath = typeof firstWorkspace === 'string' && firstWorkspace.trim().length > 0;
  return hasCwd || hasWsPath;
}

async function persistHookWorkspace(
  input: CommonHookInput,
  workspaceRoot: string,
  dataDir?: string,
): Promise<void> {
  if (!hasExplicitWorkspace(input)) {
    return;
  }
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

function isRecursiveGitRemoval(segment: string): boolean {
  const trimmed = segment.trim();
  if (!/(?:^|\s)(?:sudo\s+)?rm\s+/.test(trimmed)) {
    return false;
  }
  const hasRecursiveFlag =
    /(?:^|\s)--recursive(?:\s|$)/.test(trimmed) ||
    /(?:^|\s)-[a-zA-Z]*[rR][a-zA-Z]*(?:\s|$)/.test(trimmed);
  if (!hasRecursiveFlag) {
    return false;
  }
  return /(?:^|\s)['"]?(?:\.\/|[^|;&\s'"]*\/)?\.git(?:\/[^|;&\s'"]*)?['"]?(?:\s|$)/.test(trimmed);
}

const GIT_VALUE_GLOBAL_FLAGS = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--super-prefix',
  '--config-env',
]);

const GIT_PUSH_VALUE_FLAGS = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);

function tokenizeShellSegment(segment: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;
  let hasToken = false;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i] ?? '';
    if (quote !== null) {
      if (quote === '"' && ch === '\\' && i + 1 < segment.length) {
        current += segment[i + 1] ?? '';
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
        continue;
      }
      current += ch;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(current);
  }
  return tokens;
}

const SHELL_CONTROL_KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!']);

const SHELL_INTERPRETERS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash']);

const WRAPPER_VALUE_FLAGS: Record<string, ReadonlySet<string>> = {
  sudo: new Set([
    '-u',
    '-g',
    '-C',
    '-h',
    '-p',
    '-r',
    '-t',
    '-T',
    '-U',
    '-D',
    '-R',
    '--user',
    '--group',
    '--host',
    '--prompt',
  ]),
  doas: new Set(['-u', '-C']),
  env: new Set(['-u', '-C', '-S', '--unset', '--chdir', '--split-string']),
  nice: new Set(['-n', '--adjustment']),
  timeout: new Set(['-k', '-s', '--kill-after', '--signal']),
  xargs: new Set(['-I', '-L', '-n', '-P', '-d', '-E', '-s', '-a']),
  time: new Set(),
  nohup: new Set(),
  exec: new Set(),
  command: new Set(),
  builtin: new Set(),
};

function stripGroupingChars(tokens: readonly string[]): string[] {
  const cleaned: string[] = [];
  for (const raw of tokens) {
    const stripped = raw.replace(/^[({]+/, '').replace(/[)}]+$/, '');
    if (stripped.length > 0) {
      cleaned.push(stripped);
    }
  }
  return cleaned;
}

function extractCommandSubstitutions(commandLine: string): string[] {
  const nested: string[] = [];
  for (let i = 0; i < commandLine.length; i += 1) {
    if (commandLine[i] === '$' && commandLine[i + 1] === '(') {
      let depth = 1;
      let j = i + 2;
      while (j < commandLine.length && depth > 0) {
        if (commandLine[j] === '(') {
          depth += 1;
        } else if (commandLine[j] === ')') {
          depth -= 1;
        }
        j += 1;
      }
      if (depth === 0) {
        nested.push(commandLine.slice(i + 2, j - 1));
      }
      i = j - 1;
      continue;
    }
    if (commandLine[i] === '`') {
      const endIdx = commandLine.indexOf('`', i + 1);
      if (endIdx !== -1) {
        nested.push(commandLine.slice(i + 1, endIdx));
        i = endIdx;
      }
    }
  }
  return nested;
}

function skipWrapperArgs(wrapperName: string, tokens: readonly string[], startIdx: number): number {
  const valueFlags = WRAPPER_VALUE_FLAGS[wrapperName] ?? new Set<string>();
  let idx = startIdx;
  while (idx < tokens.length) {
    const token = tokens[idx] ?? '';
    if (token === '--') {
      idx += 1;
      break;
    }
    if (token.startsWith('-') && token.length > 1) {
      idx += valueFlags.has(token) ? 2 : 1;
      continue;
    }
    if (wrapperName === 'env' && /^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      idx += 1;
      continue;
    }
    break;
  }
  if (wrapperName === 'timeout' && idx < tokens.length) {
    idx += 1;
  }
  return idx;
}

function inspectTokensForDestructiveGit(
  rawTokens: readonly string[],
  depth: number,
): string | null {
  const tokens = stripGroupingChars(rawTokens);
  let idx = 0;
  while (idx < tokens.length) {
    const token = tokens[idx] ?? '';
    const lower = token.toLowerCase();
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token) || SHELL_CONTROL_KEYWORDS.has(lower)) {
      idx += 1;
      continue;
    }

    const base = path.posix.basename(token.replace(/\\/g, '/')).toLowerCase();
    if (base in WRAPPER_VALUE_FLAGS) {
      idx = skipWrapperArgs(base, tokens, idx + 1);
      continue;
    }

    if (SHELL_INTERPRETERS.has(base)) {
      let shIdx = idx + 1;
      while (shIdx < tokens.length) {
        const shTok = tokens[shIdx] ?? '';
        if (shTok === '-c' || /^-[a-zA-Z]*c$/.test(shTok)) {
          const script = tokens[shIdx + 1];
          if (script) {
            const nestedReason = isDestructiveShellCommandInternal(script, depth + 1);
            if (nestedReason) {
              return nestedReason;
            }
          }
          break;
        }
        if (!shTok.startsWith('-')) {
          break;
        }
        shIdx += 1;
      }
      return null;
    }

    break;
  }

  const binToken = tokens[idx];
  if (!binToken || path.posix.basename(binToken.replace(/\\/g, '/')).toLowerCase() !== 'git') {
    return null;
  }
  idx += 1;

  while (idx < tokens.length) {
    const token = tokens[idx] ?? '';
    if (!token.startsWith('-') || token === '-') {
      const subcommand = token.toLowerCase();
      const args = tokens.slice(idx + 1);

      if (subcommand === 'push') {
        const hasSafeLease = args.some(
          (a) => a === '--force-with-lease' || a.startsWith('--force-with-lease='),
        );
        const hasForceFlag = args.some(
          (a) =>
            a === '--force' ||
            a === '--force=true' ||
            a === '-f' ||
            /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a),
        );
        const posArgs = extractPushPositionalArgs(args);
        const hasForceRefspec = posArgs.some((a) => a.startsWith('+'));
        const targetsDefaultBranch =
          posArgs.length < 2 ||
          posArgs.some((a) => /(?:^|[:/])(?:main|master)$/.test(a.replace(/^\+/, '')));

        if ((hasForceFlag || hasForceRefspec) && !hasSafeLease && targetsDefaultBranch) {
          return 'VibeGuard: Force-pushing to the default branch can permanently overwrite commit history. Confirm if this is intentional.';
        }
      }

      if (subcommand === 'reset' && args.includes('--hard')) {
        return 'VibeGuard: `git reset --hard` discards all local uncommitted work. Consider creating a VibeGuard snapshot first.';
      }
      return null;
    }
    if (GIT_VALUE_GLOBAL_FLAGS.has(token)) {
      idx += 2;
      continue;
    }
    idx += 1;
  }

  return null;
}

function extractPushPositionalArgs(args: readonly string[]): string[] {
  const positional: string[] = [];
  let afterDoubleDash = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (afterDoubleDash) {
      positional.push(arg);
      continue;
    }
    if (arg === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (GIT_PUSH_VALUE_FLAGS.has(arg)) {
      i += 1;
      continue;
    }
    if (arg.startsWith('-')) {
      continue;
    }
    positional.push(arg);
  }
  return positional;
}

function isDestructiveShellCommandInternal(commandLine: string, depth: number): string | null {
  if (depth > 4) {
    return null;
  }
  const cmd = commandLine.trim();
  if (cmd.length === 0) {
    return null;
  }

  for (const nestedCmd of extractCommandSubstitutions(cmd)) {
    const nestedReason = isDestructiveShellCommandInternal(nestedCmd, depth + 1);
    if (nestedReason) {
      return nestedReason;
    }
  }

  const segments = cmd.split(/&&|\|\||[;|]/);
  for (const segment of segments) {
    if (isRecursiveGitRemoval(segment)) {
      return 'VibeGuard: Removing .git will destroy all repository history and snapshots. Confirm if intentional.';
    }

    const tokens = tokenizeShellSegment(segment);
    const reason = inspectTokensForDestructiveGit(tokens, depth);
    if (reason) {
      return reason;
    }
  }

  return null;
}

/**
 * Detects destructive Git/filesystem commands that should always require explicit confirmation.
 */
export function isDestructiveShellCommand(commandLine: string): string | null {
  return isDestructiveShellCommandInternal(commandLine, 0);
}

/**
 * Returns `true` when `filePath` is documentation, rules, or project scaffolding
 * (exempt from the "PRD.md missing" PreToolUse reminder).
 * Returns `false` for empty/missing paths so guards fail safe rather than silently skipping.
 */
export function isDocumentationOrConfigPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').trim();
  if (normalized.length === 0) {
    return false;
  }
  const baseName = path.posix.basename(normalized);
  if (baseName.toLowerCase().endsWith('.md')) {
    return true;
  }
  if (CONFIG_ROOT_FILENAMES.has(baseName)) {
    return true;
  }
  return (
    normalized.includes('/.agents/') ||
    normalized.startsWith('.agents/') ||
    normalized.includes('/.vscode/') ||
    normalized.startsWith('.vscode/') ||
    normalized.includes('/.github/') ||
    normalized.startsWith('.github/')
  );
}

/**
 * Handles Antigravity `SessionStart` hook: injects deterministic workspace state & PRD guidance.
 */
export async function handleSessionStart(
  input: CommonHookInput,
  options?: { dataDir?: string },
): Promise<SessionStartOutput> {
  const workspaceRoot = resolveWorkspaceDir(input);
  await persistHookWorkspace(input, workspaceRoot, options?.dataDir);
  const health = await inspectWorkspaceDocHealth(workspaceRoot);

  const stackNames = health.stacks.all.map((s) => s.displayName).join(', ');
  const missingDocs = (['PRD.md', 'ARCHITECTURE.md', 'README.md', 'AGENTS.md'] as const).filter(
    (name) => health.docs[name].status === 'missing',
  );

  const lines: string[] = [
    `[VibeGuard] Workspace phase: ${health.phase} | Stack(s): ${stackNames} | Git: ${health.isGitRepo ? 'active' : 'not initialized'}`,
  ];

  const planLabel = health.activePlanPath ? `Plan (${health.activePlanPath})` : 'PRD.md';
  if (health.prdProgress.total > 0) {
    lines.push(
      `${planLabel} progress: ${health.prdProgress.done}/${health.prdProgress.total} (${health.prdProgress.percent}%)${health.prdProgress.nextTask ? ` — Next task: "${health.prdProgress.nextTask}"` : ''}`,
    );
  }

  if (missingDocs.length > 0) {
    lines.push(`Missing docs: ${missingDocs.join(', ')}`);
  }

  if ((health.structureWarningsCount ?? 0) > 0) {
    const entries: Array<{ file: string; warnings: readonly string[] }> = (
      ['PRD.md', 'ARCHITECTURE.md', 'README.md', 'AGENTS.md'] as const
    )
      .map((name) => ({ file: name, warnings: health.docs[name].structureWarnings ?? [] }))
      .filter((entry) => entry.warnings.length > 0);
    if (health.activePlanPath && (health.activePlanWarnings?.length ?? 0) > 0) {
      entries.push({
        file: health.activePlanPath,
        warnings: health.activePlanWarnings ?? [],
      });
    }
    const summary = formatDocStructureWarnings(entries);
    if (summary) {
      lines.push(`Doc structure warnings (${health.structureWarningsCount}): ${summary}`);
    }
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

  if (health.phase === 'empty-folder' || health.phase === 'needs-kickoff') {
    lines.push(
      'Guidance: If the user starts with a broad or vague idea, use the `vibeguard-kickoff` skill to frame PRD.md, ARCHITECTURE.md, README.md, and AGENTS.md before writing application code.',
    );
  } else if (health.prdProgress.total > 0 && health.prdProgress.done >= health.prdProgress.total) {
    lines.push(
      'Guidance: Active plan is 100% complete. Stay in maintenance mode or use `/plan` to create a new plan under `docs/plan/` before building major new features.',
    );
  } else {
    lines.push(
      'Guidance: Use `/plan` (and the `vibeguard-milestone` skill) before implementing the next milestone, and keep your active plan (`docs/plan/` or `PRD.md`) checkboxes updated.',
    );
  }

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: lines.join('\n'),
        },
      },
    ],
  };
}

async function readCooldownState(stateFilePath: string): Promise<Record<string, number>> {
  try {
    const raw = await readFileIfExists(stateFilePath);
    if (raw === null) {
      return {};
    }
    const parsed = JSON.parse(raw) as Record<string, number> | null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const sanitized: Record<string, number> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'number' && Number.isFinite(value)) {
          sanitized[key] = value;
        }
      }
      return sanitized;
    }
  } catch {
    // Corrupted cooldown file starts fresh.
  }
  return {};
}

async function claimCooldownSlot(
  stateFilePath: string,
  workspaceRoot: string,
  cooldownMs: number,
  now: number,
): Promise<{ claimed: boolean; previousTimestamp: number | null }> {
  return withFileLock(stateFilePath, async () => {
    const lastByRoot = await readCooldownState(stateFilePath);
    const lastAt = typeof lastByRoot[workspaceRoot] === 'number' ? lastByRoot[workspaceRoot] : null;
    if (lastAt !== null && now - lastAt < cooldownMs) {
      return { claimed: false, previousTimestamp: lastAt };
    }
    lastByRoot[workspaceRoot] = now;
    await atomicWriteFile(stateFilePath, JSON.stringify(lastByRoot));
    return { claimed: true, previousTimestamp: lastAt };
  });
}

async function releaseCooldownSlot(
  stateFilePath: string,
  workspaceRoot: string,
  claimedAt: number,
  previousTimestamp: number | null,
): Promise<void> {
  await withFileLock(stateFilePath, async () => {
    const lastByRoot = await readCooldownState(stateFilePath);
    if (lastByRoot[workspaceRoot] !== claimedAt) {
      return;
    }
    if (previousTimestamp === null) {
      delete lastByRoot[workspaceRoot];
    } else {
      lastByRoot[workspaceRoot] = previousTimestamp;
    }
    await atomicWriteFile(stateFilePath, JSON.stringify(lastByRoot));
  });
}

async function tryAutoSnapshotWithCooldown(
  workspaceRoot: string,
  cooldownMs: number,
  stateFilePath: string,
  now: number,
): Promise<void> {
  let claim: { claimed: boolean; previousTimestamp: number | null } = {
    claimed: false,
    previousTimestamp: null,
  };
  let createdSnapshot = false;
  try {
    claim = await claimCooldownSlot(stateFilePath, workspaceRoot, cooldownMs, now);
    if (!claim.claimed) {
      return;
    }

    const git = new GitClient(workspaceRoot);
    if (!(await git.isRepository())) {
      return;
    }
    const dirty = await git.getDirtyFiles();
    if (dirty.length === 0) {
      return;
    }

    const snapshots = new SnapshotManager(git);
    const created = await snapshots.createSnapshot('auto');
    if (created) {
      createdSnapshot = true;
      await snapshots.pruneAutoSnapshots(20);
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[VibeGuard] Auto-snapshot skipped: ${msg}\n`);
  } finally {
    if (claim.claimed && !createdSnapshot) {
      await releaseCooldownSlot(stateFilePath, workspaceRoot, now, claim.previousTimestamp).catch(
        () => undefined,
      );
    }
  }
}

async function checkDefaultBranchReminder(
  workspaceRoot: string,
  cooldownMs: number,
  stateFilePath: string,
  now: number,
): Promise<string | null> {
  let claim: { claimed: boolean; previousTimestamp: number | null } = {
    claimed: false,
    previousTimestamp: null,
  };
  let warned = false;
  try {
    claim = await claimCooldownSlot(stateFilePath, workspaceRoot, cooldownMs, now);
    if (!claim.claimed) {
      return null;
    }

    const git = new GitClient(workspaceRoot);
    if (!(await git.isRepository()) || !(await git.hasRemoteOrigin())) {
      return null;
    }
    const branch = await git.getCurrentBranch();
    if (branch !== 'main' && branch !== 'master') {
      return null;
    }

    warned = true;
    return `VibeGuard: You are editing application code directly on \`${branch}\` while remote \`origin\` is configured. Consider creating a feature branch (e.g. \`feat/...\` via the \`vibeguard-git-flow\` skill), or approve to continue on \`${branch}\`.`;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[VibeGuard] Branch check skipped: ${msg}\n`);
    return null;
  } finally {
    if (claim.claimed && !warned) {
      await releaseCooldownSlot(stateFilePath, workspaceRoot, now, claim.previousTimestamp).catch(
        () => undefined,
      );
    }
  }
}

/**
 * Handles Antigravity `PreToolUse` hook:
 * - Guards destructive shell commands (`force_ask`)
 * - Reminds non-blockingly (`ask`) if writing code without a `PRD.md`
 * - Reminds gently (`ask`, 1h cooldown) if editing code on `main`/`master` with `origin`
 * - Triggers cooldown-gated isolated Auto-Snapshot before code edits
 */
export async function handlePreToolUse(
  input: PreToolUseInput,
  options?: {
    autoSnapshotCooldownMs?: number;
    branchReminderCooldownMs?: number;
    stateFilePath?: string;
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
    const targetPath = String(args.Path ?? args.TargetFile ?? args.path ?? '');
    if (!isDocumentationOrConfigPath(targetPath)) {
      const health = await inspectWorkspaceDocHealth(workspaceRoot, {
        checkBrokenPaths: false,
        checkCodeHygiene: false,
      });
      const now = options?.now ?? Date.now();
      const cooldownMs = options?.autoSnapshotCooldownMs ?? DEFAULT_COOLDOWN_MS;
      const stateFile =
        options?.stateFilePath ?? path.join(resolvedDataDir, 'vibeguard-autosnap-state.json');
      await tryAutoSnapshotWithCooldown(workspaceRoot, cooldownMs, stateFile, now);

      if (health.docs['PRD.md'].status === 'missing') {
        return {
          decision: 'ask',
          reason:
            'VibeGuard: No PRD.md found in this project yet. Run the `vibeguard-kickoff` skill to frame PRD.md and ARCHITECTURE.md first, or approve to proceed directly.',
        };
      }

      const branchCooldownMs =
        options?.branchReminderCooldownMs ?? DEFAULT_BRANCH_REMINDER_COOLDOWN_MS;
      const branchStateFile =
        options?.branchStateFilePath ??
        path.join(resolvedDataDir, 'vibeguard-branch-reminder-state.json');
      const branchWarning = await checkDefaultBranchReminder(
        workspaceRoot,
        branchCooldownMs,
        branchStateFile,
        now,
      );
      if (branchWarning) {
        return { decision: 'ask', reason: branchWarning };
      }
    }
  }

  return { decision: 'allow' };
}

const MAX_STOP_RADAR_FILE_BYTES = 512 * 1024;

/**
 * Handles Antigravity `Stop` hook (max 1 gentle continuation):
 * Reminds the agent to verify checks, fix Radar findings, and update `PRD.md`
 * if source code changed without touching `PRD.md` yet. Strictly prevents infinite loops.
 */
export async function handleStop(
  input: StopInput,
  options?: { dataDir?: string },
): Promise<StopOutput> {
  const workspaceRoot = resolveWorkspaceDir(input);
  await persistHookWorkspace(input, workspaceRoot, options?.dataDir);

  if (input.continuationActive === true) {
    return { decision: 'allow' };
  }
  if (input.terminationReason && input.terminationReason !== 'NO_TOOL_CALL') {
    return { decision: 'allow' };
  }
  if (input.fullyIdle === false) {
    return { decision: 'allow' };
  }

  const git = new GitClient(workspaceRoot);
  if (!(await git.isRepository())) {
    return { decision: 'allow' };
  }

  const dirtyFiles = await git.getDirtyFiles();
  const radarSamples: string[] = [];
  let radarTotal = 0;
  const oversizedDirty: OversizedFileFinding[] = [];
  for (const relPath of dirtyFiles.slice(0, 20)) {
    const normalizedRel = relPath.replace(/\\/g, '/');
    const isTestOrFixture =
      /\.(test|spec)\.[cm]?[jt]sx?$/i.test(normalizedRel) ||
      /(^|\/)fixtures\//i.test(normalizedRel);
    const checkRadar = isSupportedRadarFile(normalizedRel) && !isTestOrFixture;
    const checkHygiene = isSourceCodeFile(normalizedRel);
    if (!checkRadar && !checkHygiene) {
      continue;
    }
    try {
      const content = await readBoundedWorkspaceFile(
        workspaceRoot,
        relPath,
        MAX_STOP_RADAR_FILE_BYTES,
      );
      if (content === null) {
        continue;
      }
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
        if (lineCount > DEFAULT_OVERSIZED_FILE_LINES) {
          oversizedDirty.push({ filePath: normalizedRel, lineCount });
        }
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
  if (hasCodeChanges) {
    const planOrPrdTouched = dirtyFiles.some((file) => {
      const normalized = file.replace(/\\/g, '/');
      return (
        path.posix.basename(normalized) === 'PRD.md' ||
        /docs\/plan\/[^/]+\/plan\.md$/.test(normalized)
      );
    });
    if (!planOrPrdTouched) {
      const health = await inspectWorkspaceDocHealth(workspaceRoot, {
        checkBrokenPaths: false,
        checkCodeHygiene: false,
      });
      if (
        health.docs['PRD.md'].status === 'ready' &&
        health.prdProgress.total > 0 &&
        health.prdProgress.done < health.prdProgress.total
      ) {
        const targetDoc = health.activePlanPath ?? 'PRD.md';
        reminders.push(
          `VibeGuard Stop Check: Source files were modified. Before concluding, confirm relevant lint/typecheck/tests passed and update completed checkboxes in ${targetDoc} (plus README.md and AGENTS.md if needed).`,
        );
      }
    }
  }

  if (reminders.length > 0) {
    return {
      decision: 'continue',
      reason: reminders.join(' '),
    };
  }

  return { decision: 'allow' };
}
