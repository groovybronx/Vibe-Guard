import { access, readFile } from 'node:fs/promises';
import * as path from 'node:path';

export type SetupGuardLocale = 'en' | 'fr';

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
  locale: SetupGuardLocale;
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

const ENV_IGNORE_PATTERNS = new Set([
  '.env',
  '.env*',
  '.env.*',
  '**/.env',
  '**/.env*',
  '*.env',
  '/.env',
  '/.env*',
]);

/**
 * Checks whether `.gitignore` content excludes `.env` files.
 */
export function isEnvIgnoredInGitignore(gitignoreContent: string): boolean {
  const lines = gitignoreContent.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#') || line.startsWith('!')) {
      continue;
    }
    if (ENV_IGNORE_PATTERNS.has(line)) {
      return true;
    }
  }
  return false;
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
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
    readFile(path.join(workspaceRoot, '.gitignore'), 'utf8').catch(() => null),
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
  const fr = input.locale === 'fr';
  const installLabel = fr ? 'Installer' : 'Install';
  const fixLabel = fr ? 'Corriger' : 'Fix';
  const configureAllLabel = fr ? 'Tout installer' : 'Install all';

  // 1. Git & Secrets (migrated auto-preflight checks)
  const gitSecretsItems: SetupGuardItem[] = [
    {
      id: 'git-repo',
      label: fr ? 'Dépôt Git (main)' : 'Git repository (main)',
      status: input.isGitRepo ? 'ok' : 'missing',
      detail: input.isGitRepo
        ? fr
          ? 'Initialisé'
          : 'Initialized'
        : fr
          ? 'Requis pour snapshots & Blast Radius'
          : 'Required for snapshots & Blast Radius',
      actionId: input.isGitRepo ? undefined : 'initGit',
      actionLabel: installLabel,
    },
    {
      id: 'env-gitignore',
      label: fr ? '.env protégé (.gitignore)' : '.env protected (.gitignore)',
      status: input.isEnvIgnored ? 'ok' : 'missing',
      detail: input.isEnvIgnored
        ? fr
          ? 'Fichiers .env exclus'
          : '.env files excluded'
        : fr
          ? 'Exclure .env* pour éviter les fuites'
          : 'Exclude .env* to prevent leaks',
      actionId: input.isEnvIgnored ? undefined : 'protectEnv',
      actionLabel: fixLabel,
    },
    {
      id: 'radar-secrets',
      label: fr ? 'Aucun secret Radar critique' : 'No critical Radar secrets',
      status: input.criticalSecretsCount === 0 ? 'ok' : 'warning',
      detail:
        input.criticalSecretsCount === 0
          ? fr
            ? 'Aucune fuite active'
            : 'No active leaks'
          : fr
            ? `${input.criticalSecretsCount} secret(s) détecté(s)`
            : `${input.criticalSecretsCount} secret(s) detected`,
      actionId: input.criticalSecretsCount > 0 ? 'scanRadar' : undefined,
      actionLabel: fr ? 'Inspecter' : 'Inspect',
    },
  ];

  // 2. Quality & Stack
  const qualityItems: SetupGuardItem[] = [
    {
      id: 'editorconfig',
      label: '.editorconfig',
      status: input.hasEditorConfig ? 'ok' : 'missing',
      detail: input.hasEditorConfig
        ? fr
          ? 'Formatage universel actif'
          : 'Universal formatting active'
        : fr
          ? 'Règles d’indentation multi-stack'
          : 'Multi-stack indentation rules',
      actionId: input.hasEditorConfig ? undefined : 'initWorkspaceQuality',
      actionLabel: installLabel,
    },
    {
      id: 'gitignore',
      label: '.gitignore',
      status: input.hasGitignore ? 'ok' : 'missing',
      detail: input.hasGitignore
        ? fr
          ? 'Présent'
          : 'Present'
        : fr
          ? 'Généré via API GitHub selon la stack'
          : 'Generated via GitHub API for stack',
      actionId: input.hasGitignore ? undefined : 'initWorkspaceQuality',
      actionLabel: installLabel,
    },
    {
      id: 'vscode-settings',
      label: '.vscode/settings.json',
      status: input.hasVscodeSettings ? 'ok' : 'missing',
      detail: input.hasVscodeSettings
        ? 'formatOnSave'
        : fr
          ? 'Ajoute formatOnSave + fins de ligne LF'
          : 'Adds formatOnSave + LF endings',
      actionId: input.hasVscodeSettings ? undefined : 'initWorkspaceQuality',
      actionLabel: installLabel,
    },
    {
      id: 'vscode-extensions',
      label: '.vscode/extensions.json',
      status: input.hasVscodeExtensions ? 'ok' : 'missing',
      detail: input.hasVscodeExtensions
        ? fr
          ? 'Extensions recommandées'
          : 'Recommended extensions'
        : fr
          ? 'Linters recommandés pour la stack'
          : 'Recommended stack linters',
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
        ? fr
          ? 'Pre-commit + Conventional Commits'
          : 'Pre-commit + Conventional Commits'
        : fr
          ? 'Configuration hooks polyglottes'
          : 'Polyglot hooks configuration',
      actionId: input.isGitRepo && !input.hasLefthookConfig ? 'initLefthook' : undefined,
      actionLabel: installLabel,
    },
    {
      id: 'lefthook-cli',
      label: fr ? 'CLI lefthook' : 'lefthook CLI',
      status: input.hasLefthookBinary ? 'ok' : 'missing',
      detail: input.hasLefthookBinary
        ? fr
          ? 'Installé dans PATH'
          : 'Installed in PATH'
        : input.lefthookInstallCommand,
      actionId: input.hasLefthookBinary ? undefined : 'installLefthookCli',
      actionLabel: installLabel,
      installCommand: input.hasLefthookBinary ? undefined : input.lefthookInstallCommand,
    },
    {
      id: 'gitleaks-cli',
      label: fr ? 'CLI gitleaks' : 'gitleaks CLI',
      status: input.hasGitleaksBinary ? 'ok' : 'missing',
      detail: input.hasGitleaksBinary
        ? fr
          ? 'Installé dans PATH'
          : 'Installed in PATH'
        : input.gitleaksInstallCommand,
      actionId: input.hasGitleaksBinary ? undefined : 'installGitleaksCli',
      actionLabel: installLabel,
      installCommand: input.hasGitleaksBinary ? undefined : input.gitleaksInstallCommand,
    },
  ];

  // 4. Debug & CI/CD
  const debugCiItems: SetupGuardItem[] = [
    {
      id: 'launch-config',
      label: fr ? 'Debug F5 (.vscode/launch.json)' : 'F5 Debug (.vscode/launch.json)',
      status: input.hasLaunchConfig ? 'ok' : 'missing',
      detail: input.hasLaunchConfig
        ? fr
          ? 'Configuré'
          : 'Configured'
        : fr
          ? 'Lancement rapide F5'
          : 'One-key F5 launch',
      actionId: input.hasLaunchConfig ? undefined : 'initDebugConfig',
      actionLabel: installLabel,
    },
  ];
  if (input.isGitRepo && input.hasDetectableCiScripts) {
    debugCiItems.push({
      id: 'github-ci',
      label: 'GitHub Actions CI',
      status: input.hasGithubWorkflow ? 'ok' : 'missing',
      detail: input.hasGithubWorkflow
        ? '.github/workflows/ci.yml'
        : fr
          ? 'Génère ci.yml pour la stack'
          : 'Generates ci.yml for stack',
      actionId: input.hasGithubWorkflow ? undefined : 'initGithubWorkflow',
      actionLabel: installLabel,
    });
  }
  if (input.isGitRepo && input.hasRemoteOrigin) {
    debugCiItems.push({
      id: 'release-guard',
      label: 'Release & Changelog',
      status: input.hasReleaseGuard ? 'ok' : 'missing',
      detail: input.hasReleaseGuard
        ? 'release-please + CHANGELOG.md'
        : fr
          ? 'Configure release-please'
          : 'Configures release-please',
      actionId: input.hasReleaseGuard ? undefined : 'initReleaseGuard',
      actionLabel: installLabel,
    });
  }

  // 5. GitHub & Security
  const githubItems: SetupGuardItem[] = [
    {
      id: 'gh-cli',
      label: fr ? 'CLI GitHub (gh)' : 'GitHub CLI (gh)',
      status: input.hasGhBinary ? 'ok' : 'missing',
      detail: input.hasGhBinary
        ? fr
          ? 'Installé dans PATH'
          : 'Installed in PATH'
        : input.ghInstallCommand,
      actionId: input.hasGhBinary ? undefined : 'installGhCli',
      actionLabel: installLabel,
      installCommand: input.hasGhBinary ? undefined : input.ghInstallCommand,
    },
  ];
  if (input.isGitRepo) {
    githubItems.push({
      id: 'github-remote',
      label: fr ? 'Remote GitHub (origin)' : 'GitHub remote (origin)',
      status: input.hasRemoteOrigin ? 'ok' : 'missing',
      detail: input.hasRemoteOrigin
        ? fr
          ? 'Connecté'
          : 'Connected'
        : fr
          ? 'Créer ou lier un dépôt GitHub'
          : 'Create or link a GitHub repository',
      actionId: input.hasRemoteOrigin ? undefined : 'initGithubRepo',
      actionLabel: installLabel,
    });
  }
  if (input.isGitRepo && input.hasRemoteOrigin) {
    githubItems.push({
      id: 'github-security',
      label: fr ? 'Dependabot & Sécurité GitHub' : 'Dependabot & GitHub Security',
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
      detail: input.hasAgentsMd
        ? fr
          ? 'Présent'
          : 'Present'
        : fr
          ? 'Créer AGENTS.md avec les règles projet'
          : 'Create AGENTS.md with project rules',
      actionId: input.hasAgentsMd ? undefined : 'syncAgentsMd',
      actionLabel: installLabel,
    },
    {
      id: 'agents-rules',
      label: fr ? 'Règles récurrentes synchronisées' : 'Recurring rules synced',
      status: input.pendingAgentsRuleCount === 0 ? 'ok' : 'missing',
      detail:
        input.pendingAgentsRuleCount === 0
          ? fr
            ? 'À jour'
            : 'Up to date'
          : fr
            ? `${input.pendingAgentsRuleCount} nouvelle(s) règle(s) prête(s)`
            : `${input.pendingAgentsRuleCount} new rule(s) ready`,
      actionId: input.pendingAgentsRuleCount > 0 ? 'syncAgentsMd' : undefined,
      actionLabel: fr ? 'Synchroniser' : 'Sync',
    },
  ];

  const hasMissingQuality = qualityItems.some((item) => item.status !== 'ok');

  return [
    finalizeCard('git-secrets', fr ? 'Git & Secrets' : 'Git & Secrets', gitSecretsItems, {
      globalActionId: !input.isGitRepo ? 'initGit' : !input.isEnvIgnored ? 'protectEnv' : undefined,
      globalActionLabel: !input.isGitRepo
        ? fr
          ? 'Initialiser Git'
          : 'Initialize Git'
        : !input.isEnvIgnored
          ? fr
            ? 'Protéger .env'
            : 'Protect .env'
          : undefined,
    }),
    finalizeCard('quality-stack', fr ? 'Qualité & Stack' : 'Quality & Stack', qualityItems, {
      globalActionId: hasMissingQuality ? 'initWorkspaceQuality' : undefined,
      globalActionLabel: configureAllLabel,
    }),
    finalizeCard(
      'git-hooks',
      fr ? 'Hooks Git (Lefthook + Gitleaks)' : 'Git Hooks (Lefthook + Gitleaks)',
      hooksItems,
      {
        globalActionId: input.isGitRepo && !input.hasLefthookConfig ? 'initLefthook' : undefined,
        globalActionLabel: fr ? 'Configurer hooks' : 'Setup hooks',
      },
    ),
    finalizeCard('debug-ci', fr ? 'Debug & CI/CD' : 'Debug & CI/CD', debugCiItems),
    finalizeCard('github-security', fr ? 'GitHub & Sécurité' : 'GitHub & Security', githubItems),
    finalizeCard(
      'agents-md',
      fr ? 'Mémoire Agent (AGENTS.md)' : 'Agent Memory (AGENTS.md)',
      agentsItems,
      {
        globalActionId:
          !input.hasAgentsMd || input.pendingAgentsRuleCount > 0 ? 'syncAgentsMd' : undefined,
        globalActionLabel: fr ? 'Synchroniser AGENTS.md' : 'Sync AGENTS.md',
        badge: input.pendingAgentsRuleCount > 0 ? `${input.pendingAgentsRuleCount}` : undefined,
      },
    ),
  ];
}
