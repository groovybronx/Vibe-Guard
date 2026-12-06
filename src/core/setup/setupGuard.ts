import * as path from 'node:path';
import { fileExists, readFileIfExists } from '../fs/fsHelpers';
import { evaluateEnvIgnoreCoverage } from './envGuard';

export type SetupGuardItemStatus = 'ok' | 'missing' | 'warning';

export type SetupGuardCategoryId =
  'git-secrets' | 'quality-stack' | 'git-hooks' | 'debug-ci' | 'github-security' | 'agents-md';

export type SetupGuardActionTarget =
  | 'initGit'
  | 'protectEnv'
  | 'scanRadar'
  | 'initWorkspaceQuality'
  | 'initLefthook'
  | 'installLefthookCli'
  | 'installGitleaksCli'
  | 'initDebugConfig'
  | 'initGithubWorkflow'
  | 'initReleaseGuard'
  | 'initGithubRepo'
  | 'configureGithubSecurity'
  | 'installGhCli'
  | 'syncAgentsMd';

export interface SetupGuardItem {
  id: string;
  label: string;
  status: SetupGuardItemStatus;
  detail: string;
  actionId?: SetupGuardActionTarget;
  actionLabel?: string;
  installCommand?: string;
}

export interface SetupGuardCard {
  id: SetupGuardCategoryId;
  title: string;
  doneCount: number;
  totalCount: number;
  status: SetupGuardItemStatus;
  items: SetupGuardItem[];
  globalActionId?: SetupGuardActionTarget;
  globalActionLabel?: string;
  badge?: string;
}

export interface SetupGuardEvaluationInput {
  isGitRepo: boolean;
  isEnvIgnored: boolean;
  criticalSecretsCount: number;
  hasEditorConfig: boolean;
  hasGitignore: boolean;
  hasVscodeSettings: boolean;
  hasVscodeExtensions: boolean;
  hasLefthookConfig: boolean;
  hasLefthookBinary: boolean;
  hasGitleaksBinary: boolean;
  lefthookInstallCommand: string;
  gitleaksInstallCommand: string;
  hasLaunchConfig: boolean;
  hasGithubWorkflow: boolean;
  hasDetectableCiScripts: boolean;
  hasReleaseGuard: boolean;
  hasRemoteOrigin: boolean;
  hasDependabotConfig: boolean;
  hasGhBinary: boolean;
  ghInstallCommand: string;
  hasAgentsMd: boolean;
  pendingAgentsRuleCount: number;
}

export interface SetupGuardFilesInspection {
  hasEditorConfig: boolean;
  hasGitignore: boolean;
  isEnvIgnored: boolean;
  hasVscodeSettings: boolean;
  hasVscodeExtensions: boolean;
  hasLaunchConfig: boolean;
}

/**
 * Checks whether `.gitignore` content effectively excludes `.env` files,
 * accounting for later `!` negation rules (e.g., `.env*` followed by `!.env`).
 */
export function isEnvIgnoredInGitignore(gitignoreContent: string): boolean {
  const coverage = evaluateEnvIgnoreCoverage(gitignoreContent);
  return coverage.coversBaseEnv;
}

/**
 * Inspects granular local setup files in a workspace (zero vscode dependency).
 */
export async function inspectSetupGuardFiles(
  workspaceRoot: string,
): Promise<SetupGuardFilesInspection> {
  const [
    hasEditorConfig,
    gitignoreContent,
    hasVscodeSettings,
    hasVscodeExtensions,
    hasLaunchConfig,
  ] = await Promise.all([
    fileExists(path.join(workspaceRoot, '.editorconfig')),
    readFileIfExists(path.join(workspaceRoot, '.gitignore')),
    fileExists(path.join(workspaceRoot, '.vscode', 'settings.json')),
    fileExists(path.join(workspaceRoot, '.vscode', 'extensions.json')),
    fileExists(path.join(workspaceRoot, '.vscode', 'launch.json')),
  ]);

  return {
    hasEditorConfig,
    hasGitignore: gitignoreContent !== null,
    isEnvIgnored: gitignoreContent !== null && isEnvIgnoredInGitignore(gitignoreContent),
    hasVscodeSettings,
    hasVscodeExtensions,
    hasLaunchConfig,
  };
}

function summarizeCardStatus(items: readonly SetupGuardItem[]): SetupGuardItemStatus {
  if (items.some((item) => item.status === 'warning')) {
    return 'warning';
  }
  if (items.every((item) => item.status === 'ok')) {
    return 'ok';
  }
  return 'missing';
}

function finalizeCard(
  id: SetupGuardCategoryId,
  title: string,
  items: SetupGuardItem[],
  options: {
    globalActionId?: SetupGuardActionTarget;
    globalActionLabel?: string;
    badge?: string;
  } = {},
): SetupGuardCard {
  const doneCount = items.filter((item) => item.status === 'ok').length;
  const status = summarizeCardStatus(items);
  return {
    id,
    title,
    doneCount,
    totalCount: items.length,
    status,
    items,
    globalActionId: status !== 'ok' ? options.globalActionId : undefined,
    globalActionLabel: status !== 'ok' ? options.globalActionLabel : undefined,
    badge: options.badge,
  };
}

/**
 * Builds granular accordion cards for Setup Guard (shared by IDE Dashboard and MCP App).
 */
export function buildSetupGuardCards(input: SetupGuardEvaluationInput): SetupGuardCard[] {
  const installLabel = 'Install';
  const fixLabel = 'Fix';
  const configureAllLabel = 'Install all';

  // 1. Git & Secrets (migrated auto-preflight checks)
  const gitSecretsItems: SetupGuardItem[] = [
    {
      id: 'git-repo',
      label: 'Git repository (main)',
      status: input.isGitRepo ? 'ok' : 'missing',
      detail: input.isGitRepo ? 'Initialized' : 'Required for snapshots & Blast Radius',
      actionId: input.isGitRepo ? undefined : 'initGit',
      actionLabel: installLabel,
    },
    {
      id: 'env-gitignore',
      label: '.env protected (.gitignore)',
      status: input.isEnvIgnored ? 'ok' : 'missing',
      detail: input.isEnvIgnored ? '.env files excluded' : 'Exclude .env* to prevent leaks',
      actionId: input.isEnvIgnored ? undefined : 'protectEnv',
      actionLabel: fixLabel,
    },
    {
      id: 'radar-secrets',
      label: 'No critical Radar secrets',
      status: input.criticalSecretsCount === 0 ? 'ok' : 'warning',
      detail:
        input.criticalSecretsCount === 0
          ? 'No active leaks'
          : `${input.criticalSecretsCount} secret(s) detected`,
      actionId: input.criticalSecretsCount > 0 ? 'scanRadar' : undefined,
      actionLabel: 'Inspect',
    },
  ];

  // 2. Quality & Stack
  const qualityItems: SetupGuardItem[] = [
    {
      id: 'editorconfig',
      label: '.editorconfig',
      status: input.hasEditorConfig ? 'ok' : 'missing',
      detail: input.hasEditorConfig
        ? 'Universal formatting active'
        : 'Multi-stack indentation rules',
      actionId: input.hasEditorConfig ? undefined : 'initWorkspaceQuality',
      actionLabel: installLabel,
    },
    {
      id: 'gitignore',
      label: '.gitignore',
      status: input.hasGitignore ? 'ok' : 'missing',
      detail: input.hasGitignore ? 'Present' : 'Generated via GitHub API for stack',
      actionId: input.hasGitignore ? undefined : 'initWorkspaceQuality',
      actionLabel: installLabel,
    },
    {
      id: 'vscode-settings',
      label: '.vscode/settings.json',
      status: input.hasVscodeSettings ? 'ok' : 'missing',
      detail: input.hasVscodeSettings ? 'formatOnSave' : 'Adds formatOnSave + LF endings',
      actionId: input.hasVscodeSettings ? undefined : 'initWorkspaceQuality',
      actionLabel: installLabel,
    },
    {
      id: 'vscode-extensions',
      label: '.vscode/extensions.json',
      status: input.hasVscodeExtensions ? 'ok' : 'missing',
      detail: input.hasVscodeExtensions ? 'Recommended extensions' : 'Recommended stack linters',
      actionId: input.hasVscodeExtensions ? undefined : 'initWorkspaceQuality',
      actionLabel: installLabel,
    },
  ];

  // 3. Git Hooks (Lefthook + Gitleaks)
  const hooksItems: SetupGuardItem[] = [
    {
      id: 'lefthook-config',
      label: 'lefthook.yml',
      status: input.hasLefthookConfig ? 'ok' : 'missing',
      detail: input.hasLefthookConfig
        ? 'Pre-commit + Conventional Commits'
        : 'Polyglot hooks configuration',
      actionId: input.isGitRepo && !input.hasLefthookConfig ? 'initLefthook' : undefined,
      actionLabel: installLabel,
    },
    {
      id: 'lefthook-cli',
      label: 'lefthook CLI',
      status: input.hasLefthookBinary ? 'ok' : 'missing',
      detail: input.hasLefthookBinary ? 'Installed in PATH' : input.lefthookInstallCommand,
      actionId: input.hasLefthookBinary ? undefined : 'installLefthookCli',
      actionLabel: installLabel,
      installCommand: input.hasLefthookBinary ? undefined : input.lefthookInstallCommand,
    },
    {
      id: 'gitleaks-cli',
      label: 'gitleaks CLI',
      status: input.hasGitleaksBinary ? 'ok' : 'missing',
      detail: input.hasGitleaksBinary ? 'Installed in PATH' : input.gitleaksInstallCommand,
      actionId: input.hasGitleaksBinary ? undefined : 'installGitleaksCli',
      actionLabel: installLabel,
      installCommand: input.hasGitleaksBinary ? undefined : input.gitleaksInstallCommand,
    },
  ];

  // 4. Debug & CI/CD
  const debugCiItems: SetupGuardItem[] = [
    {
      id: 'launch-config',
      label: 'F5 Debug (.vscode/launch.json)',
      status: input.hasLaunchConfig ? 'ok' : 'missing',
      detail: input.hasLaunchConfig ? 'Configured' : 'One-key F5 launch',
      actionId: input.hasLaunchConfig ? undefined : 'initDebugConfig',
      actionLabel: installLabel,
    },
  ];
  if (input.isGitRepo && input.hasDetectableCiScripts) {
    debugCiItems.push({
      id: 'github-ci',
      label: 'GitHub Actions CI',
      status: input.hasGithubWorkflow ? 'ok' : 'missing',
      detail: input.hasGithubWorkflow ? '.github/workflows/ci.yml' : 'Generates ci.yml for stack',
      actionId: input.hasGithubWorkflow ? undefined : 'initGithubWorkflow',
      actionLabel: installLabel,
    });
  }
  if (input.isGitRepo && input.hasRemoteOrigin) {
    debugCiItems.push({
      id: 'release-guard',
      label: 'Release & Changelog',
      status: input.hasReleaseGuard ? 'ok' : 'missing',
      detail: input.hasReleaseGuard ? 'release-please + CHANGELOG.md' : 'Configures release-please',
      actionId: input.hasReleaseGuard ? undefined : 'initReleaseGuard',
      actionLabel: installLabel,
    });
  }

  // 5. GitHub & Security
  const githubItems: SetupGuardItem[] = [
    {
      id: 'gh-cli',
      label: 'GitHub CLI (gh)',
      status: input.hasGhBinary ? 'ok' : 'missing',
      detail: input.hasGhBinary ? 'Installed in PATH' : input.ghInstallCommand,
      actionId: input.hasGhBinary ? undefined : 'installGhCli',
      actionLabel: installLabel,
      installCommand: input.hasGhBinary ? undefined : input.ghInstallCommand,
    },
  ];
  if (input.isGitRepo) {
    githubItems.push({
      id: 'github-remote',
      label: 'GitHub remote (origin)',
      status: input.hasRemoteOrigin ? 'ok' : 'missing',
      detail: input.hasRemoteOrigin ? 'Connected' : 'Create or link a GitHub repository',
      actionId: input.hasRemoteOrigin ? undefined : 'initGithubRepo',
      actionLabel: installLabel,
    });
  }
  if (input.isGitRepo && input.hasRemoteOrigin) {
    githubItems.push({
      id: 'github-security',
      label: 'Dependabot & GitHub Security',
      status: input.hasDependabotConfig ? 'ok' : 'missing',
      detail: input.hasDependabotConfig
        ? '.github/dependabot.yml'
        : 'Push Protection · Dependabot · CodeQL · Ruleset',
      actionId: input.hasDependabotConfig ? undefined : 'configureGithubSecurity',
      actionLabel: installLabel,
    });
  }

  // 6. AGENTS.md
  const agentsItems: SetupGuardItem[] = [
    {
      id: 'agents-file',
      label: 'AGENTS.md',
      status: input.hasAgentsMd ? 'ok' : 'missing',
      detail: input.hasAgentsMd ? 'Present' : 'Create AGENTS.md with project rules',
      actionId: input.hasAgentsMd ? undefined : 'syncAgentsMd',
      actionLabel: installLabel,
    },
    {
      id: 'agents-rules',
      label: 'Recurring rules synced',
      status: input.pendingAgentsRuleCount === 0 ? 'ok' : 'missing',
      detail:
        input.pendingAgentsRuleCount === 0
          ? 'Up to date'
          : `${input.pendingAgentsRuleCount} new rule(s) ready`,
      actionId: input.pendingAgentsRuleCount > 0 ? 'syncAgentsMd' : undefined,
      actionLabel: 'Sync',
    },
  ];

  const hasMissingQuality = qualityItems.some((item) => item.status !== 'ok');

  return [
    finalizeCard('git-secrets', 'Git & Secrets', gitSecretsItems, {
      globalActionId: !input.isGitRepo ? 'initGit' : !input.isEnvIgnored ? 'protectEnv' : undefined,
      globalActionLabel: !input.isGitRepo
        ? 'Initialize Git'
        : !input.isEnvIgnored
          ? 'Protect .env'
          : undefined,
    }),
    finalizeCard('quality-stack', 'Quality & Stack', qualityItems, {
      globalActionId: hasMissingQuality ? 'initWorkspaceQuality' : undefined,
      globalActionLabel: configureAllLabel,
    }),
    finalizeCard('git-hooks', 'Git Hooks (Lefthook + Gitleaks)', hooksItems, {
      globalActionId: input.isGitRepo && !input.hasLefthookConfig ? 'initLefthook' : undefined,
      globalActionLabel: 'Setup hooks',
    }),
    finalizeCard('debug-ci', 'Debug & CI/CD', debugCiItems),
    finalizeCard('github-security', 'GitHub & Security', githubItems),
    finalizeCard('agents-md', 'Agent Memory (AGENTS.md)', agentsItems, {
      globalActionId:
        !input.hasAgentsMd || input.pendingAgentsRuleCount > 0 ? 'syncAgentsMd' : undefined,
      globalActionLabel: 'Sync AGENTS.md',
      badge: input.pendingAgentsRuleCount > 0 ? `${input.pendingAgentsRuleCount}` : undefined,
    }),
  ];
}
