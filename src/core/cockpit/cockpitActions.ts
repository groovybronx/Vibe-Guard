import { mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import {
  buildManagedSection,
  buildPolyglotProjectContext,
  hasSyncChanges,
  mergeAgentsMarkdown,
  VIBEGUARD_END_MARKER,
  VIBEGUARD_START_MARKER,
} from '../agents/agentsSync';
import type { RecommendedRule } from '../agents/ruleTracker';
import { fileExists, isPathWithinDirectory, readFileIfExists } from '../fs/fsHelpers';
import { GitClient, type InitRepositoryResult } from '../git/gitClient';
import { SnapshotManager } from '../git/snapshotManager';
import {
  configureGithubRepoSecurity,
  createGhCliTransport,
  parseGithubOwnerRepo,
  writeDependabotConfig,
} from '../github/githubSecurity';
import {
  detectReleaseProjectProfile,
  generateReleaseGuardFiles,
  inspectReleaseSetup,
  type ReleaseProjectProfile,
  type ReleaseSetupStatus,
} from '../release/releaseGuard';
import { detectWorkspaceStack, writeLaunchConfig } from '../setup/debugConfig';
import { protectEnvInGitignore, type ProtectEnvResult } from '../setup/envGuard';
import { writeGithubCiWorkflow } from '../setup/githubWorkflow';
import {
  detectExternalTools,
  type ExternalToolsStatus,
  installLefthookHooks,
  writeLefthookConfig,
  type WriteLefthookResult,
} from '../setup/hooksGuard';
import {
  applyWorkspaceQualityBaseline,
  type WorkspaceQualityResult,
} from '../setup/workspaceQuality';
import { detectWorkspaceStacks, type StackProfile } from '../stacks/stackRegistry';
import type { CockpitActionName } from './cockpitContract';
import {
  invalidateWorkspaceRadarCache,
  MAX_COCKPIT_RADAR_FILES,
  runWorkspaceRadarScan,
} from './cockpitRadar';
import { type CockpitSnapshot, getCockpitSnapshot } from './cockpitSnapshot';

export interface CockpitActionResult {
  ok: boolean;
  message: string;
  warnings?: string[];
  snapshot: CockpitSnapshot;
}

interface ApplyQualityExecutionResult {
  stacks: readonly StackProfile[];
  quality: WorkspaceQualityResult;
}

interface SetupLefthookExecutionResult {
  isGitRepo: boolean;
  stacks: readonly StackProfile[];
  tools: ExternalToolsStatus;
  writeResult: WriteLefthookResult | null;
  installWarning?: string;
}

interface SetupReleaseExecutionResult {
  profile: ReleaseProjectProfile;
  defaultBranch: string;
  status: ReleaseSetupStatus;
  workflowPath: string;
  changelogPath: string;
  createdChangelog: boolean;
}

const LEARNED_RULE_LINE_RE = /^- (.+?) _\(x(\d+)\)_$/;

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

function extractExistingLearnedRules(existingAgents: string | null): RecommendedRule[] {
  if (!existingAgents) {
    return [];
  }
  const startIdx = existingAgents.indexOf(VIBEGUARD_START_MARKER);
  const endIdx = existingAgents.indexOf(VIBEGUARD_END_MARKER);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return [];
  }
  const managedSlice = existingAgents.slice(startIdx + VIBEGUARD_START_MARKER.length, endIdx);
  const rules: RecommendedRule[] = [];
  for (const rawLine of managedSlice.split(/\r?\n/)) {
    const match = LEARNED_RULE_LINE_RE.exec(rawLine.trim());
    if (!match) {
      continue;
    }
    const text = match[1].trim();
    const count = Number.parseInt(match[2], 10);
    rules.push({
      id: `existing:${rules.length}`,
      category: 'radar',
      count: Number.isFinite(count) && count > 0 ? count : 1,
      text,
    });
  }
  return rules;
}

function mergeLearnedRules(
  existingRules: readonly RecommendedRule[],
  recommendedRules: readonly RecommendedRule[],
): RecommendedRule[] {
  const merged = new Map<string, RecommendedRule>();
  for (const rule of existingRules) {
    merged.set(rule.text, rule);
  }
  for (const rule of recommendedRules) {
    const prev = merged.get(rule.text);
    if (prev) {
      merged.set(rule.text, {
        ...rule,
        count: Math.max(prev.count, rule.count),
      });
    } else {
      merged.set(rule.text, rule);
    }
  }
  return Array.from(merged.values());
}

async function listExistingReleasePaths(workspaceRoot: string): Promise<string[]> {
  const checked = await Promise.all(
    RELEASE_CANDIDATE_FILES.map(async (rel) =>
      (await fileExists(path.join(workspaceRoot, rel))) ? rel : null,
    ),
  );
  return checked.filter((p): p is string => p !== null);
}

async function executeInitGit(workspaceRoot: string): Promise<InitRepositoryResult> {
  return new GitClient(workspaceRoot).initRepository();
}

async function executeProtectEnv(workspaceRoot: string): Promise<ProtectEnvResult> {
  return protectEnvInGitignore(workspaceRoot);
}

async function executeApplyQuality(workspaceRoot: string): Promise<ApplyQualityExecutionResult> {
  const detected = await detectWorkspaceStacks(workspaceRoot);
  const quality = await applyWorkspaceQualityBaseline(workspaceRoot, detected.all);
  return { stacks: detected.all, quality };
}

async function executeSetupLefthook(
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

async function executeSetupRelease(workspaceRoot: string): Promise<SetupReleaseExecutionResult> {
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
        : 'Working tree has no uncommitted changes to snapshot.',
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
    invalidateWorkspaceRadarCache(workspaceRoot);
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
    invalidateWorkspaceRadarCache(workspaceRoot);
    const agentsPath = path.join(workspaceRoot, 'AGENTS.md');
    const [existing, packageJsonContent, stacks, radarScan] = await Promise.all([
      readFileIfExists(agentsPath),
      readFileIfExists(path.join(workspaceRoot, 'package.json')),
      detectWorkspaceStacks(workspaceRoot),
      runWorkspaceRadarScan(workspaceRoot, { bypassCache: true }),
    ]);
    const context = buildPolyglotProjectContext(
      stacks,
      packageJsonContent,
      path.basename(workspaceRoot),
    );
    const existingRules = extractExistingLearnedRules(existing);
    const mergedRules = mergeLearnedRules(existingRules, radarScan.recommendedRules);
    const section = buildManagedSection(mergedRules, context);
    const nextContent = mergeAgentsMarkdown(existing, section, context);
    if (!hasSyncChanges(existing, nextContent)) {
      return {
        ok: true,
        message: 'AGENTS.md is already up to date.',
        snapshot: await getCockpitSnapshot(workspaceRoot, { radarScan }),
      };
    }
    await writeFile(agentsPath, nextContent, 'utf8');
    return {
      ok: true,
      message: existing === null ? 'Created AGENTS.md.' : 'Updated AGENTS.md.',
      snapshot: await getCockpitSnapshot(workspaceRoot, { radarScan }),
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
    const activeRemoteCount = report.results.filter(
      (r) => r.status === 'enabled' || r.status === 'already-enabled',
    ).length;
    const warnings = report.results
      .filter((r) => r.status === 'failed' || r.status === 'skipped-plan-limit')
      .map((r) => `${r.feature} (${r.status}): ${r.detail}`);
    if (activeRemoteCount === 0) {
      return {
        ok: false,
        message: dependabotRes.written
          ? `Created .github/dependabot.yml locally, but remote GitHub security configuration failed for ${target.owner}/${target.repo} (0/${report.results.length} active).`
          : `Failed to configure remote GitHub security for ${target.owner}/${target.repo} (0/${report.results.length} active).`,
        warnings: warnings.length > 0 ? warnings : undefined,
        snapshot: await getCockpitSnapshot(workspaceRoot),
      };
    }
    return {
      ok: true,
      message: `GitHub security configured for ${target.owner}/${target.repo} (${activeRemoteCount}/${report.results.length} active${dependabotRes.written ? ', created .github/dependabot.yml' : ''}).`,
      warnings: warnings.length > 0 ? warnings : undefined,
      snapshot: await getCockpitSnapshot(workspaceRoot),
    };
  }

  // action === 'scanRadar'
  invalidateWorkspaceRadarCache(workspaceRoot);
  const scan = await runWorkspaceRadarScan(workspaceRoot, { bypassCache: true });
  const warnings = [
    ...scan.sampleWarnings,
    ...scan.failedFiles.slice(0, 3).map((f) => `${f.relPath}: scan failed (${f.message})`),
  ];
  if (scan.omittedCount > 0) {
    warnings.push(
      `${scan.omittedCount} eligible file(s) omitted beyond the ${MAX_COCKPIT_RADAR_FILES}-file limit.`,
    );
  }
  const allFailed = scan.scannedCount === 0 && scan.failedFiles.length > 0;
  const isPartial = scan.omittedCount > 0 || scan.failedFiles.length > 0;
  const message = allFailed
    ? `Radar scan failed: unable to read ${scan.failedFiles.length} eligible file(s).`
    : isPartial
      ? `Radar scan partial: ${scan.findingsCount} finding(s) (${scan.criticalCount} critical) across ${scan.scannedCount} file(s) (${scan.failedFiles.length} failed, ${scan.omittedCount} omitted).`
      : `Radar scan complete: ${scan.findingsCount} finding(s) (${scan.criticalCount} critical) across ${scan.scannedCount} file(s).`;

  return {
    ok: !allFailed,
    message,
    warnings: warnings.length > 0 ? warnings : undefined,
    snapshot: await getCockpitSnapshot(workspaceRoot, { radarScan: scan }),
  };
}
