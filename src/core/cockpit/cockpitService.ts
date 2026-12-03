import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { inspectWorkspaceDocHealth, type WorkspaceDocHealth } from '../docs/docHealth';
import { analyzeBlastRadius } from '../git/blastRadius';
import { GitClient } from '../git/gitClient';
import { SnapshotManager } from '../git/snapshotManager';
import { hasDependabotConfig } from '../github/githubSecurity';
import {
  detectReleaseProjectProfile,
  generateReleaseGuardFiles,
  inspectReleaseSetup,
} from '../release/releaseGuard';
import { protectEnvInGitignore } from '../setup/envGuard';
import { hasDetectableCi, hasGithubWorkflow, writeGithubCiWorkflow } from '../setup/githubWorkflow';
import {
  detectExternalTools,
  type ExternalToolsStatus,
  installLefthookHooks,
  writeLefthookConfig,
} from '../setup/hooksGuard';
import {
  buildSetupGuardCards,
  inspectSetupGuardFiles,
  type SetupGuardCard,
} from '../setup/setupGuard';
import { applyWorkspaceQualityBaseline } from '../setup/workspaceQuality';
import { detectWorkspaceStacks } from '../stacks/stackRegistry';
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
  | 'setupRelease';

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

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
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
    externalTools,
    setupFiles,
  ] = await Promise.all([
    inspectWorkspaceDocHealth(workspaceRoot),
    git.isRepository(),
    hasGithubWorkflow(workspaceRoot),
    hasDetectableCi(workspaceRoot),
    hasDependabotConfig(workspaceRoot),
    fileExists(path.join(workspaceRoot, '.github', 'workflows', 'release-please.yml')),
    fileExists(path.join(workspaceRoot, 'release-please-config.json')),
    detectExternalTools(),
    inspectSetupGuardFiles(workspaceRoot),
  ]);

  const hasReleaseGuard = releaseWorkflow || releaseConfig;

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
    criticalSecretsCount: 0,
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
    pendingAgentsRuleCount: 0,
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
    const res = await git.initRepository();
    return {
      ok: res.success,
      message: res.success
        ? 'Git repository initialized on main.'
        : (res.errorMessage ?? 'Git initialization failed.'),
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  if (action === 'protectEnv') {
    const res = await protectEnvInGitignore(workspaceRoot);
    return {
      ok: true,
      message: res.changed
        ? `Protected .env in .gitignore (${res.addedEntries.join(', ')}).`
        : '.env is already protected in .gitignore.',
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  if (action === 'applyQuality') {
    const detected = await detectWorkspaceStacks(workspaceRoot);
    const res = await applyWorkspaceQualityBaseline(workspaceRoot, detected.all);
    return {
      ok: true,
      message:
        res.touchedFiles.length > 0
          ? `Quality baseline updated: ${res.touchedFiles.join(', ')}.`
          : 'Workspace quality baseline is already up to date.',
      warnings: res.warnings.length > 0 ? res.warnings : undefined,
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  if (action === 'setupLefthook') {
    if (!(await git.isRepository())) {
      return {
        ok: false,
        message: 'Initialize Git first before configuring Lefthook.',
        snapshot: await getCockpitSnapshot(workspaceRoot),
      };
    }
    const [detected, tools] = await Promise.all([
      detectWorkspaceStacks(workspaceRoot),
      detectExternalTools(),
    ]);
    await writeLefthookConfig(workspaceRoot, detected.all, true);
    const warnings: string[] = [];
    if (tools.lefthook) {
      const installRes = await installLefthookHooks(workspaceRoot);
      if (!installRes.installed && installRes.errorMessage) {
        warnings.push(installRes.errorMessage);
      }
    } else {
      warnings.push(`lefthook not found (${tools.installCommands.lefthook})`);
    }
    if (!tools.gitleaks) {
      warnings.push(`gitleaks not found (${tools.installCommands.gitleaks})`);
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

  // action === 'setupRelease'
  const candidateFiles = [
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
  const existingPaths = (
    await Promise.all(
      candidateFiles.map(async (rel) =>
        (await fileExists(path.join(workspaceRoot, rel))) ? rel : null,
      ),
    )
  ).filter((p): p is string => p !== null);

  const status = inspectReleaseSetup(existingPaths);
  const [pkg, py, cargo, pubspec] = await Promise.all([
    readFile(path.join(workspaceRoot, 'package.json'), 'utf8').catch(() => null),
    readFile(path.join(workspaceRoot, 'pyproject.toml'), 'utf8').catch(() => null),
    readFile(path.join(workspaceRoot, 'Cargo.toml'), 'utf8').catch(() => null),
    readFile(path.join(workspaceRoot, 'pubspec.yaml'), 'utf8').catch(() => null),
  ]);
  const profile = detectReleaseProjectProfile(existingPaths, pkg, py, {
    cargoToml: cargo,
    pubspecYaml: pubspec,
  });
  const generated = generateReleaseGuardFiles(profile, 'main', {
    hasExistingChangelog: status.hasChangelog,
  });

  const wfPath = path.join(workspaceRoot, '.github', 'workflows', 'release-please.yml');
  await mkdir(path.dirname(wfPath), { recursive: true });
  await Promise.all([
    writeFile(wfPath, generated.workflowYaml, 'utf8'),
    writeFile(path.join(workspaceRoot, 'release-please-config.json'), generated.configJson, 'utf8'),
    writeFile(
      path.join(workspaceRoot, '.release-please-manifest.json'),
      generated.manifestJson,
      'utf8',
    ),
    ...(generated.changelogMd !== null
      ? [writeFile(path.join(workspaceRoot, 'CHANGELOG.md'), generated.changelogMd, 'utf8')]
      : []),
  ]);

  return {
    ok: true,
    message: `Release & Changelog Guard configured (${profile.releaseType} v${profile.version}).`,
    snapshot: await getCockpitSnapshot(workspaceRoot),
  };
}
