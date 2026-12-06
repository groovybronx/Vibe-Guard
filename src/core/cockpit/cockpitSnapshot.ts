import * as path from 'node:path';
import { inspectWorkspaceDocHealth, type WorkspaceDocHealth } from '../docs/docHealth';
import { fileExists, readFileIfExists } from '../fs/fsHelpers';
import { analyzeBlastRadius } from '../git/blastRadius';
import { GitClient } from '../git/gitClient';
import { SnapshotManager } from '../git/snapshotManager';
import { hasDependabotConfig } from '../github/githubSecurity';
import { inspectReleaseSetup } from '../release/releaseGuard';
import { hasDetectableCi, hasGithubWorkflow } from '../setup/githubWorkflow';
import { detectExternalTools, type ExternalToolsStatus } from '../setup/hooksGuard';
import {
  buildSetupGuardCards,
  inspectSetupGuardFiles,
  type SetupGuardCard,
} from '../setup/setupGuard';
import type { BlastRadiusReport, SnapshotMeta, VibeGuardConfig } from '../types';
import {
  computeRadarMetrics,
  runWorkspaceRadarScan,
  type WorkspaceRadarScanResult,
} from './cockpitRadar';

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

export interface GetCockpitSnapshotOptions {
  radarScan?: WorkspaceRadarScanResult;
}

const DEFAULT_BLAST_CONFIG: VibeGuardConfig = {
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

/**
 * Aggregates complete, deterministic workspace status for the unified VibeGuard Cockpit
 * (used by the MCP App across Antigravity IDE and Antigravity 2.0).
 */
export async function getCockpitSnapshot(
  workspaceRoot: string,
  options?: GetCockpitSnapshotOptions,
): Promise<CockpitSnapshot> {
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
    radarScan,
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
    options?.radarScan ? Promise.resolve(options.radarScan) : runWorkspaceRadarScan(workspaceRoot),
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

  const radarMetrics = computeRadarMetrics(radarScan, agentsMdContent);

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
