import { mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import {
  buildManagedSection,
  buildPolyglotProjectContext,
  hasSyncChanges,
  mergeAgentsMarkdown,
} from '../agents/agentsSync';
import {
  createInitialTrackerState,
  deriveRecommendedRules,
  recordOccurrence,
} from '../agents/ruleTracker';
import { inspectWorkspaceDocHealth, type WorkspaceDocHealth } from '../docs/docHealth';
import { fileExists, readFileIfExists } from '../fs/fsHelpers';
import { analyzeBlastRadius } from '../git/blastRadius';
import { GitClient, type InitRepositoryResult } from '../git/gitClient';
import { SnapshotManager } from '../git/snapshotManager';
import {
  configureGithubRepoSecurity,
  createGhCliTransport,
  hasDependabotConfig,
  parseGithubOwnerRepo,
  writeDependabotConfig,
} from '../github/githubSecurity';
import { isPathWithinDirectory } from '../plugin/workspaceStore';
import { analyzeDocument, collectWorkspaceRadarFiles } from '../radar/analyzer';
import {
  detectReleaseProjectProfile,
  generateReleaseGuardFiles,
  inspectReleaseSetup,
  type ReleaseProjectProfile,
  type ReleaseSetupStatus,
} from '../release/releaseGuard';
import { detectWorkspaceStack, writeLaunchConfig } from '../setup/debugConfig';
import { protectEnvInGitignore, type ProtectEnvResult } from '../setup/envGuard';
import { hasDetectableCi, hasGithubWorkflow, writeGithubCiWorkflow } from '../setup/githubWorkflow';
import {
  detectExternalTools,
  type ExternalToolsStatus,
  installLefthookHooks,
  writeLefthookConfig,
  type WriteLefthookResult,
} from '../setup/hooksGuard';
import {
  buildSetupGuardCards,
  inspectSetupGuardFiles,
  type SetupGuardCard,
} from '../setup/setupGuard';
import {
  applyWorkspaceQualityBaseline,
  type WorkspaceQualityResult,
} from '../setup/workspaceQuality';
import { detectWorkspaceStacks, type StackProfile } from '../stacks/stackRegistry';
import type { BlastRadiusReport, SnapshotMeta, VibeGuardConfig } from '../types';

export type CockpitSetupActionId =
  'initGit' | 'applyQuality' | 'setupLefthook' | 'setupCi' | 'setupRelease';

export interface CockpitSetupAction {
  id: CockpitSetupActionId;
  label: string;
  description: string;
}

export interface CockpitSnapshot {
  workspaceRoot: string;
  projectName: string;
  phase: WorkspaceDocHealth['phase'];
  stacks: string[];
  docHealth: WorkspaceDocHealth;
  isGitRepo: boolean;
  hasRemoteOrigin: boolean;
  hasDependabot: boolean;
  blastRadius: BlastRadiusReport | null;
  snapshots: SnapshotMeta[];
  externalTools: ExternalToolsStatus;
  setupActions: CockpitSetupAction[];
  setupCards: SetupGuardCard[];
}

export type CockpitActionName =
  | 'createSnapshot'
  | 'rollbackLatest'
  | 'initGit'
  | 'protectEnv'
  | 'applyQuality'
  | 'setupLefthook'
  | 'setupCi'
  | 'setupRelease'
  | 'setupDebug'
  | 'syncAgents'
  | 'githubSecurity'
  | 'scanRadar';

export interface CockpitActionResult {
  ok: boolean;
  message: string;
  warnings?: string[];
  snapshot: CockpitSnapshot;
}

const DEFAULT_BLAST_CONFIG: VibeGuardConfig = {
  language: 'auto',
  blastRadius: {
    warnFiles: 5,
    criticalFiles: 10,
    warnDeletedLines: 250,
    criticalDeletedLines: 500,
  },
  sensitivePaths: [
    '**/.env*',
    '**/auth/**',
    '**/migrations/**',
    '**/prisma/schema.prisma',
    '**/drizzle/**',
    'package.json',
  ],
  radarDebounceMs: 300,
  autoSnapshot: {
    enabled: true,
    cooldownMs: 120_000,
    maxRetained: 20,
  },
};

const MAX_COCKPIT_RADAR_FILES = 200;
const MAX_COCKPIT_RADAR_FILE_BYTES = 512 * 1024;

async function inspectWorkspaceRadarMetrics(
  workspaceRoot: string,
  agentsMdContent: string | null,
): Promise<{ criticalSecretsCount: number; pendingAgentsRuleCount: number }> {
  let radarFiles: string[] = [];
  try {
    radarFiles = (await collectWorkspaceRadarFiles(workspaceRoot)).slice(
      0,
      MAX_COCKPIT_RADAR_FILES,
    );
  } catch {
    return { criticalSecretsCount: 0, pendingAgentsRuleCount: 0 };
  }

  let criticalSecretsCount = 0;
  let trackerState = createInitialTrackerState();

  for (const relPath of radarFiles) {
    try {
      const content = await readFileIfExists(path.join(workspaceRoot, relPath));
      if (content === null || Buffer.byteLength(content, 'utf8') > MAX_COCKPIT_RADAR_FILE_BYTES) {
        continue;
      }
      const findings = await analyzeDocument(relPath, content);
      for (const finding of findings) {
        if (finding.severity === 'critical') {
          criticalSecretsCount += 1;
        }
        trackerState = recordOccurrence(trackerState, {
          kind: 'radar',
          ruleId: finding.ruleId,
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[VibeGuard Cockpit] Failed to scan "${relPath}": ${message}\n`);
    }
  }

  const recommended = deriveRecommendedRules(trackerState, 'en', 2);
  const existingAgents = agentsMdContent ?? '';
  const pendingAgentsRuleCount = recommended.filter(
    (rule) => !existingAgents.includes(rule.text),
  ).length;

  return { criticalSecretsCount, pendingAgentsRuleCount };
}

/**
 * Aggregates complete, deterministic workspace status for the unified VibeGuard Cockpit
 * (used by the MCP App across Antigravity IDE and Antigravity 2.0).
 */
export async function getCockpitSnapshot(workspaceRoot: string): Promise<CockpitSnapshot> {
  const git = new GitClient(workspaceRoot);
  const snapshotManager = new SnapshotManager(git);

  const [
    docHealth,
    isGitRepo,
    hasWorkflow,
    detectableCi,
    hasDependabot,
    releaseWorkflow,
    releaseConfig,
    hasChangelog,
    externalTools,
    setupFiles,
    agentsMdContent,
  ] = await Promise.all([
    inspectWorkspaceDocHealth(workspaceRoot),
    git.isRepository(),
    hasGithubWorkflow(workspaceRoot),
    hasDetectableCi(workspaceRoot),
    hasDependabotConfig(workspaceRoot),
    fileExists(path.join(workspaceRoot, '.github', 'workflows', 'release-please.yml')),
    fileExists(path.join(workspaceRoot, 'release-please-config.json')),
    fileExists(path.join(workspaceRoot, 'CHANGELOG.md')),
    detectExternalTools(),
    inspectSetupGuardFiles(workspaceRoot),
    readFileIfExists(path.join(workspaceRoot, 'AGENTS.md')),
  ]);

  const releaseExistingPaths: string[] = [];
  if (releaseWorkflow) {
    releaseExistingPaths.push('.github/workflows/release-please.yml');
  }
  if (releaseConfig) {
    releaseExistingPaths.push('release-please-config.json');
  }
  if (hasChangelog) {
    releaseExistingPaths.push('CHANGELOG.md');
  }
  const hasReleaseGuard = inspectReleaseSetup(releaseExistingPaths).isConfigured;

  const radarMetrics = await inspectWorkspaceRadarMetrics(workspaceRoot, agentsMdContent);

  let hasRemoteOrigin = false;
  let blastRadius: BlastRadiusReport | null = null;
  let snapshots: SnapshotMeta[] = [];

  if (isGitRepo) {
    const [remote, blast, snapList] = await Promise.all([
      git.hasRemoteOrigin(),
      analyzeBlastRadius(git, DEFAULT_BLAST_CONFIG),
      snapshotManager.listSnapshots(),
    ]);
    hasRemoteOrigin = remote;
    blastRadius = blast;
    snapshots = snapList.slice(0, 5);
  }

  const setupActions: CockpitSetupAction[] = [];
  if (!isGitRepo) {
    setupActions.push({
      id: 'initGit',
      label: 'Initialize Git',
      description: 'Creates main branch, safe .gitignore, and initial commit',
    });
  }
  if (!docHealth.hasEditorConfig) {
    setupActions.push({
      id: 'applyQuality',
      label: 'Workspace Quality & Stack',
      description: '.editorconfig + .gitignore + formatOnSave + recommended extensions',
    });
  }
  if (isGitRepo && !docHealth.hasLefthook) {
    setupActions.push({
      id: 'setupLefthook',
      label: 'Git Hooks (Lefthook + Gitleaks)',
      description: 'Secret scan + native lint/format + Conventional Commits',
    });
  }
  if (isGitRepo && !hasWorkflow && detectableCi) {
    setupActions.push({
      id: 'setupCi',
      label: 'Generate GitHub Actions CI',
      description: 'Creates .github/workflows/ci.yml for detected stack(s)',
    });
  }
  if (isGitRepo && hasRemoteOrigin && !hasReleaseGuard) {
    setupActions.push({
      id: 'setupRelease',
      label: 'Setup Release & Changelog',
      description: 'Configures release-please + CHANGELOG.md',
    });
  }

  const setupCards = buildSetupGuardCards({
    locale: 'en',
    isGitRepo,
    isEnvIgnored: setupFiles.isEnvIgnored,
    criticalSecretsCount: radarMetrics.criticalSecretsCount,
    hasEditorConfig: setupFiles.hasEditorConfig,
    hasGitignore: setupFiles.hasGitignore,
    hasVscodeSettings: setupFiles.hasVscodeSettings,
    hasVscodeExtensions: setupFiles.hasVscodeExtensions,
    hasLefthookConfig: docHealth.hasLefthook,
    hasLefthookBinary: externalTools.lefthook,
    hasGitleaksBinary: externalTools.gitleaks,
    lefthookInstallCommand: externalTools.installCommands.lefthook,
    gitleaksInstallCommand: externalTools.installCommands.gitleaks,
    hasLaunchConfig: setupFiles.hasLaunchConfig,
    hasGithubWorkflow: hasWorkflow,
    hasDetectableCiScripts: detectableCi,
    hasReleaseGuard,
    hasRemoteOrigin,
    hasDependabotConfig: hasDependabot,
    hasGhBinary: externalTools.gh,
    ghInstallCommand: externalTools.installCommands.gh,
    hasAgentsMd: docHealth.docs['AGENTS.md'].status !== 'missing',
    pendingAgentsRuleCount: radarMetrics.pendingAgentsRuleCount,
  });

  return {
    workspaceRoot,
    projectName: path.basename(workspaceRoot) || 'project',
    phase: docHealth.phase,
    stacks: docHealth.stacks.all.map((s) => s.displayName),
    docHealth,
    isGitRepo,
    hasRemoteOrigin,
    hasDependabot,
    blastRadius,
    snapshots,
    externalTools,
    setupActions,
    setupCards,
  };
}

const RELEASE_CANDIDATE_FILES: readonly string[] = [
  'package.json',
  'pyproject.toml',
  'go.mod',
  'Cargo.toml',
  'composer.json',
  'pubspec.yaml',
  '.github/workflows/release-please.yml',
  'release-please-config.json',
  'CHANGELOG.md',
];

export interface ApplyQualityExecutionResult {
  stacks: readonly StackProfile[];
  quality: WorkspaceQualityResult;
}

export interface SetupLefthookExecutionResult {
  isGitRepo: boolean;
  stacks: readonly StackProfile[];
  tools: ExternalToolsStatus;
  writeResult: WriteLefthookResult | null;
  installWarning?: string;
}

export interface SetupReleaseExecutionResult {
  profile: ReleaseProjectProfile;
  defaultBranch: string;
  status: ReleaseSetupStatus;
  workflowPath: string;
  changelogPath: string;
  createdChangelog: boolean;
}

async function listExistingReleasePaths(workspaceRoot: string): Promise<string[]> {
  const checked = await Promise.all(
    RELEASE_CANDIDATE_FILES.map(async (rel) =>
      (await fileExists(path.join(workspaceRoot, rel))) ? rel : null,
    ),
  );
  return checked.filter((p): p is string => p !== null);
}

/**
 * Initializes a Git repository with safe defaults (shared by IDE and MCP Cockpit).
 */
export async function executeInitGit(workspaceRoot: string): Promise<InitRepositoryResult> {
  return new GitClient(workspaceRoot).initRepository();
}

/**
 * Protects `.env*` entries in `.gitignore` (shared by IDE and MCP Cockpit).
 */
export async function executeProtectEnv(workspaceRoot: string): Promise<ProtectEnvResult> {
  return protectEnvInGitignore(workspaceRoot);
}

/**
 * Applies the polyglot workspace quality baseline (shared by IDE and MCP Cockpit).
 */
export async function executeApplyQuality(
  workspaceRoot: string,
): Promise<ApplyQualityExecutionResult> {
  const detected = await detectWorkspaceStacks(workspaceRoot);
  const quality = await applyWorkspaceQualityBaseline(workspaceRoot, detected.all);
  return { stacks: detected.all, quality };
}

/**
 * Configures `lefthook.yml` and installs Git hooks when the `lefthook` binary is available
 * (shared by IDE and MCP Cockpit).
 */
export async function executeSetupLefthook(
  workspaceRoot: string,
  options: { overwrite?: boolean } = {},
): Promise<SetupLefthookExecutionResult> {
  const git = new GitClient(workspaceRoot);
  const isGitRepo = await git.isRepository();
  const [detected, tools] = await Promise.all([
    detectWorkspaceStacks(workspaceRoot),
    detectExternalTools(),
  ]);

  if (!isGitRepo) {
    return {
      isGitRepo: false,
      stacks: detected.all,
      tools,
      writeResult: null,
    };
  }

  const writeResult = await writeLefthookConfig(
    workspaceRoot,
    detected.all,
    options.overwrite ?? true,
  );
  let installWarning: string | undefined;

  if (writeResult.written && tools.lefthook) {
    const installRes = await installLefthookHooks(workspaceRoot);
    if (!installRes.installed && installRes.errorMessage) {
      installWarning = installRes.errorMessage;
    }
  }

  return {
    isGitRepo: true,
    stacks: detected.all,
    tools,
    writeResult,
    installWarning,
  };
}

/**
 * Inspects whether Release & Changelog Guard files already exist in a workspace.
 */
export async function inspectWorkspaceReleaseSetup(
  workspaceRoot: string,
): Promise<ReleaseSetupStatus> {
  const existingPaths = await listExistingReleasePaths(workspaceRoot);
  return inspectReleaseSetup(existingPaths);
}

/**
 * Generates and writes Release & Changelog Guard files (`release-please` + `CHANGELOG.md`)
 * using the active Git branch (shared by IDE and MCP Cockpit).
 */
export async function executeSetupRelease(
  workspaceRoot: string,
): Promise<SetupReleaseExecutionResult> {
  const git = new GitClient(workspaceRoot);
  const existingPaths = await listExistingReleasePaths(workspaceRoot);
  const status = inspectReleaseSetup(existingPaths);

  const [pkg, py, cargo, pubspec, isRepo] = await Promise.all([
    readFileIfExists(path.join(workspaceRoot, 'package.json')),
    readFileIfExists(path.join(workspaceRoot, 'pyproject.toml')),
    readFileIfExists(path.join(workspaceRoot, 'Cargo.toml')),
    readFileIfExists(path.join(workspaceRoot, 'pubspec.yaml')),
    git.isRepository(),
  ]);
  const profile = detectReleaseProjectProfile(existingPaths, pkg, py, {
    cargoToml: cargo,
    pubspecYaml: pubspec,
  });
  const currentBranch = isRepo ? await git.getCurrentBranch() : null;
  const defaultBranch = currentBranch && currentBranch !== 'HEAD' ? currentBranch : 'main';
  const generated = generateReleaseGuardFiles(profile, defaultBranch, {
    hasExistingChangelog: status.hasChangelog,
  });

  const workflowPath = path.join(workspaceRoot, '.github', 'workflows', 'release-please.yml');
  const configPath = path.join(workspaceRoot, 'release-please-config.json');
  const manifestPath = path.join(workspaceRoot, '.release-please-manifest.json');
  const changelogPath = path.join(workspaceRoot, 'CHANGELOG.md');
  await mkdir(path.dirname(workflowPath), { recursive: true });
  for (const target of [
    workflowPath,
    configPath,
    manifestPath,
    ...(generated.changelogMd !== null ? [changelogPath] : []),
  ]) {
    if (!(await isPathWithinDirectory(path.dirname(target), workspaceRoot))) {
      throw new Error(`Refusing to write outside authorized workspace: ${target}`);
    }
  }
  await Promise.all([
    writeFile(workflowPath, generated.workflowYaml, 'utf8'),
    writeFile(configPath, generated.configJson, 'utf8'),
    writeFile(manifestPath, generated.manifestJson, 'utf8'),
    ...(generated.changelogMd !== null
      ? [writeFile(changelogPath, generated.changelogMd, 'utf8')]
      : []),
  ]);

  return {
    profile,
    defaultBranch,
    status,
    workflowPath,
    changelogPath,
    createdChangelog: generated.changelogMd !== null,
  };
}

/**
 * Executes a deterministic VibeGuard Cockpit action and returns the refreshed snapshot.
 */
export async function runCockpitAction(
  workspaceRoot: string,
  action: CockpitActionName,
): Promise<CockpitActionResult> {
  const git = new GitClient(workspaceRoot);
  const snapshotManager = new SnapshotManager(git);

  if (action === 'createSnapshot') {
    if (!(await git.isRepository())) {
      return {
        ok: false,
        message: 'Initialize Git first before creating a snapshot.',
        snapshot: await getCockpitSnapshot(workspaceRoot),
      };
    }
    const created = await snapshotManager.createSnapshot('manual');
    return {
      ok: true,
      message: created
        ? `Snapshot created (${created.id}, ${created.filesCount} file(s)).`
        : 'Working tree has no tracked changes to snapshot.',
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  if (action === 'rollbackLatest') {
    const list = await snapshotManager.listSnapshots();
    const latest = list[0];
    if (!latest) {
      return {
        ok: false,
        message: 'No snapshot available to restore.',
        snapshot: await getCockpitSnapshot(workspaceRoot),
      };
    }
    const res = await snapshotManager.rollbackToSnapshot(latest.ref);
    return {
      ok: res.restored,
      message: res.restored
        ? `Rolled back to ${latest.id} (backup saved: ${res.backupSnapshot?.id ?? 'none'}).`
        : (res.errorMessage ?? 'Rollback failed.'),
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  if (action === 'initGit') {
    const res = await executeInitGit(workspaceRoot);
    return {
      ok: res.success,
      message: res.success
        ? 'Git repository initialized on main.'
        : (res.errorMessage ?? 'Git initialization failed.'),
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  if (action === 'protectEnv') {
    const res = await executeProtectEnv(workspaceRoot);
    return {
      ok: true,
      message: res.changed
        ? `Protected .env in .gitignore (${res.addedEntries.join(', ')}).`
        : '.env is already protected in .gitignore.',
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  if (action === 'applyQuality') {
    const { quality } = await executeApplyQuality(workspaceRoot);
    return {
      ok: true,
      message:
        quality.touchedFiles.length > 0
          ? `Quality baseline updated: ${quality.touchedFiles.join(', ')}.`
          : 'Workspace quality baseline is already up to date.',
      warnings: quality.warnings.length > 0 ? quality.warnings : undefined,
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  if (action === 'setupLefthook') {
    const res = await executeSetupLefthook(workspaceRoot, { overwrite: true });
    if (!res.isGitRepo) {
      return {
        ok: false,
        message: 'Initialize Git first before configuring Lefthook.',
        snapshot: await getCockpitSnapshot(workspaceRoot),
      };
    }
    const warnings: string[] = [];
    if (res.installWarning) {
      warnings.push(res.installWarning);
    }
    if (!res.tools.lefthook) {
      warnings.push(`lefthook not found (${res.tools.installCommands.lefthook})`);
    }
    if (!res.tools.gitleaks) {
      warnings.push(`gitleaks not found (${res.tools.installCommands.gitleaks})`);
    }
    return {
      ok: true,
      message: 'lefthook.yml configured for detected stack(s).',
      warnings: warnings.length > 0 ? warnings : undefined,
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  if (action === 'setupCi') {
    const res = await writeGithubCiWorkflow(workspaceRoot, false);
    if (res.noScriptsDetected) {
      return {
        ok: false,
        message: 'No detectable CI scripts or supported stack found.',
        snapshot: await getCockpitSnapshot(workspaceRoot),
      };
    }
    return {
      ok: res.written || res.alreadyExists,
      message: res.written
        ? 'Created .github/workflows/ci.yml.'
        : '.github/workflows/ci.yml already exists.',
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  if (action === 'setupRelease') {
    const res = await executeSetupRelease(workspaceRoot);
    return {
      ok: true,
      message: `Release & Changelog Guard configured (${res.profile.releaseType} v${res.profile.version}).`,
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  if (action === 'setupDebug') {
    const stack = await detectWorkspaceStack(workspaceRoot);
    const res = await writeLaunchConfig(workspaceRoot, stack, false);
    return {
      ok: res.written || res.alreadyExists,
      message: res.written
        ? `Created .vscode/launch.json for ${stack}.`
        : '.vscode/launch.json already exists.',
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  if (action === 'syncAgents') {
    const agentsPath = path.join(workspaceRoot, 'AGENTS.md');
    const existing = await readFileIfExists(agentsPath);
    const packageJsonContent = await readFileIfExists(path.join(workspaceRoot, 'package.json'));
    const stacks = await detectWorkspaceStacks(workspaceRoot);
    const context = buildPolyglotProjectContext(
      stacks,
      packageJsonContent,
      path.basename(workspaceRoot),
    );
    const section = buildManagedSection([], 'en', context);
    const nextContent = mergeAgentsMarkdown(existing, section, context);
    if (!hasSyncChanges(existing, nextContent)) {
      return {
        ok: true,
        message: 'AGENTS.md is already up to date.',
        snapshot: await getCockpitSnapshot(workspaceRoot),
      };
    }
    await writeFile(agentsPath, nextContent, 'utf8');
    return {
      ok: true,
      message: existing === null ? 'Created AGENTS.md.' : 'Updated AGENTS.md.',
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  if (action === 'githubSecurity') {
    if (!(await git.isRepository())) {
      return {
        ok: false,
        message: 'Initialize Git first before configuring GitHub security.',
        snapshot: await getCockpitSnapshot(workspaceRoot),
      };
    }
    const stacks = await detectWorkspaceStacks(workspaceRoot);
    const dependabotRes = await writeDependabotConfig(workspaceRoot, stacks.all, false);
    const remoteUrl = await git.getRemoteOriginUrl();
    const target = remoteUrl ? parseGithubOwnerRepo(remoteUrl) : null;
    if (!target) {
      return {
        ok: false,
        message: dependabotRes.written
          ? 'Created .github/dependabot.yml, but no GitHub origin remote was found.'
          : 'No GitHub origin remote found to configure repository security.',
        snapshot: await getCockpitSnapshot(workspaceRoot),
      };
    }
    const report = await configureGithubRepoSecurity(target, createGhCliTransport(workspaceRoot));
    const enabledCount = report.results.filter((r) => r.status === 'enabled').length;
    const warnings = report.results
      .filter((r) => r.status === 'failed' || r.status === 'skipped-plan-limit')
      .map((r) => `${r.feature} (${r.status}): ${r.detail}`);
    return {
      ok: enabledCount > 0 || dependabotRes.written,
      message: `GitHub security configured for ${target.owner}/${target.repo} (${enabledCount}/${report.results.length} enabled).`,
      warnings: warnings.length > 0 ? warnings : undefined,
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  // action === 'scanRadar'
  const radarFiles = (await collectWorkspaceRadarFiles(workspaceRoot)).slice(
    0,
    MAX_COCKPIT_RADAR_FILES,
  );
  let scannedCount = 0;
  let findingsCount = 0;
  let criticalCount = 0;
  const sampleWarnings: string[] = [];

  for (const relPath of radarFiles) {
    const content = await readFileIfExists(path.join(workspaceRoot, relPath));
    if (content === null || Buffer.byteLength(content, 'utf8') > MAX_COCKPIT_RADAR_FILE_BYTES) {
      continue;
    }
    scannedCount += 1;
    const findings = await analyzeDocument(relPath, content);
    for (const finding of findings) {
      findingsCount += 1;
      if (finding.severity === 'critical') {
        criticalCount += 1;
      }
      if (sampleWarnings.length < 5) {
        sampleWarnings.push(
          `${relPath}:${finding.range.start.line + 1} [${finding.severity}] ${finding.ruleId}`,
        );
      }
    }
  }

  return {
    ok: true,
    message: `Radar scan complete: ${findingsCount} finding(s) (${criticalCount} critical) across ${scannedCount} file(s).`,
    warnings: sampleWarnings.length > 0 ? sampleWarnings : undefined,
    snapshot: await getCockpitSnapshot(workspaceRoot),
  };
}
