import type { DocStatus, WorkspaceDocHealth } from '../../core/docs/docHealth';
import {
  buildSetupGuardCards,
  type SetupGuardActionTarget,
  type SetupGuardCard,
} from '../../core/setup/setupGuard';
import type { BlastRadiusReport, SnapshotMeta } from '../../core/types';

export type DashboardLocale = 'en' | 'fr';

export type SetupGuardActionId =
  | 'initGit'
  | 'protectEnv'
  | 'initWorkspaceQuality'
  | 'initLefthook'
  | 'initDebugConfig'
  | 'initGithubRepo'
  | 'configureGithubSecurity'
  | 'initGithubWorkflow'
  | 'initReleaseGuard'
  | 'syncAgentsMd';

export interface SetupGuardAction {
  id: SetupGuardActionId;
  command: string;
  label: string;
  description: string;
  badge?: string;
}

export interface DashboardBlastState {
  level: 'ok' | 'warning' | 'critical' | 'inactive';
  fillPercent: number;
  changedFiles: number;
  addedLines: number;
  deletedLines: number;
  sensitiveFilesTouched: string[];
  label: string;
}

export interface DashboardGitState {
  isGitRepo: boolean;
  hasRemoteOrigin: boolean;
  snapshotLabel: string;
  snapshotTooltip: string;
}

export interface DashboardDocBadge {
  fileName: 'PRD.md' | 'ARCHITECTURE.md' | 'README.md' | 'AGENTS.md';
  shortLabel: string;
  status: DocStatus;
}

export interface DashboardPrdCompass {
  hasPrd: boolean;
  done: number;
  total: number;
  percent: number;
  nextTask: string | null;
  docs: DashboardDocBadge[];
}

export interface DashboardViewState {
  locale: DashboardLocale;
  blast: DashboardBlastState;
  git: DashboardGitState;
  prdCompass: DashboardPrdCompass;
  setupActions: SetupGuardAction[];
  setupCards: SetupGuardCard[];
}

export interface DashboardModelInput {
  locale: DashboardLocale;
  isGitRepo: boolean;
  hasRemoteOrigin: boolean;
  hasLaunchConfig: boolean;
  hasGithubWorkflow: boolean;
  hasDetectableCiScripts: boolean;
  hasReleaseGuard: boolean;
  isEnvIgnored: boolean;
  hasAgentsMd: boolean;
  pendingAgentsRuleCount: number;
  hasWorkspaceQuality?: boolean;
  hasLefthookConfig?: boolean;
  hasDependabotConfig?: boolean;
  criticalSecretsCount?: number;
  hasEditorConfig?: boolean;
  hasGitignore?: boolean;
  hasVscodeSettings?: boolean;
  hasVscodeExtensions?: boolean;
  hasLefthookBinary?: boolean;
  hasGitleaksBinary?: boolean;
  hasGhBinary?: boolean;
  lefthookInstallCommand?: string;
  gitleaksInstallCommand?: string;
  ghInstallCommand?: string;
  docHealth?: WorkspaceDocHealth;
  latestSnapshot: SnapshotMeta | null;
  blastRadius: BlastRadiusReport | null;
  criticalFilesThreshold?: number;
  criticalDeletedThreshold?: number;
}

export function mapSetupActionTargetToCommand(target: SetupGuardActionTarget): {
  command: string;
  arg?: string;
} {
  switch (target) {
    case 'initGit':
      return { command: 'vibeguard.initGit' };
    case 'protectEnv':
      return { command: 'vibeguard.protectEnv' };
    case 'scanRadar':
      return { command: 'vibeguard.scanWorkspace' };
    case 'initWorkspaceQuality':
      return { command: 'vibeguard.initWorkspaceQuality' };
    case 'initLefthook':
      return { command: 'vibeguard.initLefthook' };
    case 'installLefthookCli':
      return { command: 'vibeguard.installCliTool', arg: 'lefthook' };
    case 'installGitleaksCli':
      return { command: 'vibeguard.installCliTool', arg: 'gitleaks' };
    case 'initDebugConfig':
      return { command: 'vibeguard.initDebugConfig' };
    case 'initGithubWorkflow':
      return { command: 'vibeguard.initGithubWorkflow' };
    case 'initReleaseGuard':
      return { command: 'vibeguard.initReleaseGuard' };
    case 'initGithubRepo':
      return { command: 'vibeguard.initGithubRepo' };
    case 'configureGithubSecurity':
      return { command: 'vibeguard.configureGithubSecurity' };
    case 'installGhCli':
      return { command: 'vibeguard.installCliTool', arg: 'gh' };
    case 'syncAgentsMd':
      return { command: 'vibeguard.syncAgentsMd' };
  }
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round(value)));
}

function computeBlastState(input: DashboardModelInput): DashboardBlastState {
  const { locale, isGitRepo, blastRadius } = input;

  if (!isGitRepo || !blastRadius) {
    return {
      level: 'inactive',
      fillPercent: 0,
      changedFiles: 0,
      addedLines: 0,
      deletedLines: 0,
      sensitiveFilesTouched: [],
      label: locale === 'fr' ? 'Git inactif' : 'Git inactive',
    };
  }

  const criticalFiles = Math.max(1, input.criticalFilesThreshold ?? 10);
  const criticalDeleted = Math.max(1, input.criticalDeletedThreshold ?? 500);

  const fileRatio = (blastRadius.changedFiles / criticalFiles) * 100;
  const deletedRatio = (blastRadius.deletedLines / criticalDeleted) * 100;
  let fillPercent = clampPercent(Math.max(fileRatio, deletedRatio));

  if (blastRadius.changedFiles > 0 && fillPercent < 15) {
    fillPercent = 15;
  }

  const level: DashboardBlastState['level'] =
    blastRadius.level === 'critical'
      ? 'critical'
      : blastRadius.level === 'warning'
        ? 'warning'
        : 'ok';

  if (level === 'warning' && fillPercent < 50) {
    fillPercent = 50;
  } else if (level === 'critical' && fillPercent < 85) {
    fillPercent = 85;
  }

  const label =
    level === 'critical'
      ? locale === 'fr'
        ? 'Critique'
        : 'Critical'
      : level === 'warning'
        ? locale === 'fr'
          ? 'Attention'
          : 'Warning'
        : 'OK';

  return {
    level,
    fillPercent,
    changedFiles: blastRadius.changedFiles,
    addedLines: blastRadius.addedLines,
    deletedLines: blastRadius.deletedLines,
    sensitiveFilesTouched: [...blastRadius.sensitiveFilesTouched],
    label,
  };
}

function computeSetupActions(input: DashboardModelInput): SetupGuardAction[] {
  const { locale } = input;
  const actions: SetupGuardAction[] = [];

  if (!input.isGitRepo) {
    actions.push({
      id: 'initGit',
      command: 'vibeguard.initGit',
      label: locale === 'fr' ? 'Initialiser Git (1 clic)' : 'Initialize Git (1 click)',
      description:
        locale === 'fr' ? 'Crée main + .gitignore sûr' : 'Creates main + safe .gitignore',
    });
  }

  if (!input.isEnvIgnored) {
    actions.push({
      id: 'protectEnv',
      command: 'vibeguard.protectEnv',
      label: locale === 'fr' ? 'Protéger .env dans .gitignore' : 'Protect .env in .gitignore',
      description: locale === 'fr' ? 'Exclut .env et .env.*' : 'Excludes .env and .env.*',
    });
  }

  if (input.hasWorkspaceQuality === false) {
    actions.push({
      id: 'initWorkspaceQuality',
      command: 'vibeguard.initWorkspaceQuality',
      label: locale === 'fr' ? 'Socle Qualité & Stack' : 'Workspace Quality & Stack',
      description:
        locale === 'fr'
          ? '.editorconfig + .gitignore + formatOnSave'
          : '.editorconfig + .gitignore + formatOnSave',
    });
  }

  if (input.isGitRepo && input.hasLefthookConfig === false) {
    actions.push({
      id: 'initLefthook',
      command: 'vibeguard.initLefthook',
      label:
        locale === 'fr' ? 'Hooks Git (Lefthook + Gitleaks)' : 'Git Hooks (Lefthook + Gitleaks)',
      description:
        locale === 'fr'
          ? 'Scan secrets + lint + Conventional Commits'
          : 'Secret scan + lint + Conventional Commits',
    });
  }

  if (!input.hasLaunchConfig) {
    actions.push({
      id: 'initDebugConfig',
      command: 'vibeguard.initDebugConfig',
      label: locale === 'fr' ? 'Configurer le Debug F5' : 'Configure F5 Debug',
      description: locale === 'fr' ? 'Génère .vscode/launch.json' : 'Generates .vscode/launch.json',
    });
  }

  if (input.isGitRepo && !input.hasRemoteOrigin) {
    actions.push({
      id: 'initGithubRepo',
      command: 'vibeguard.initGithubRepo',
      label: locale === 'fr' ? 'Connecter / Créer repo GitHub' : 'Connect / Create GitHub repo',
      description:
        locale === 'fr' ? 'Public / Privé + sécurité native' : 'Public / Private + native security',
    });
  }

  if (input.isGitRepo && input.hasRemoteOrigin && input.hasDependabotConfig === false) {
    actions.push({
      id: 'configureGithubSecurity',
      command: 'vibeguard.configureGithubSecurity',
      label: locale === 'fr' ? 'Sécuriser GitHub' : 'Secure GitHub Repo',
      description:
        locale === 'fr'
          ? 'Push Protection · Dependabot · CodeQL · Ruleset'
          : 'Push Protection · Dependabot · CodeQL · Ruleset',
    });
  }

  if (input.isGitRepo && !input.hasGithubWorkflow && input.hasDetectableCiScripts) {
    actions.push({
      id: 'initGithubWorkflow',
      command: 'vibeguard.initGithubWorkflow',
      label: locale === 'fr' ? 'Générer CI GitHub Actions' : 'Generate GitHub Actions CI',
      description:
        locale === 'fr' ? 'Crée .github/workflows/ci.yml' : 'Creates .github/workflows/ci.yml',
    });
  }

  if (input.isGitRepo && input.hasRemoteOrigin && !input.hasReleaseGuard) {
    actions.push({
      id: 'initReleaseGuard',
      command: 'vibeguard.initReleaseGuard',
      label: locale === 'fr' ? 'Configurer Release & Changelog' : 'Setup Release & Changelog',
      description:
        locale === 'fr' ? 'release-please + CHANGELOG.md' : 'release-please + CHANGELOG.md',
    });
  }

  if (!input.hasAgentsMd || input.pendingAgentsRuleCount > 0) {
    const pending = input.pendingAgentsRuleCount;
    actions.push({
      id: 'syncAgentsMd',
      command: 'vibeguard.syncAgentsMd',
      label: locale === 'fr' ? 'Synchroniser AGENTS.md' : 'Sync AGENTS.md',
      description: !input.hasAgentsMd
        ? locale === 'fr'
          ? 'Créer AGENTS.md avec les règles projet'
          : 'Create AGENTS.md with project rules'
        : locale === 'fr'
          ? `${pending} nouvelle(s) règle(s) prête(s)`
          : `${pending} new rule(s) ready`,
      badge: pending > 0 ? `${pending}` : undefined,
    });
  }

  return actions;
}

/**
 * Pure deterministic builder for the modular Cockpit Dashboard state (zero vscode dependency).
 */
export function buildDashboardState(input: DashboardModelInput): DashboardViewState {
  const { locale, latestSnapshot } = input;
  const dateLocale = locale === 'fr' ? 'fr-FR' : 'en-US';

  const snapshotLabel = latestSnapshot
    ? new Date(latestSnapshot.createdAt).toLocaleString(dateLocale)
    : locale === 'fr'
      ? 'Aucun snapshot'
      : 'No snapshot yet';

  const snapshotTooltip = latestSnapshot
    ? `${latestSnapshot.ref} — ${latestSnapshot.message}`
    : locale === 'fr'
      ? 'Créez un snapshot avant une modification risquée'
      : 'Create a snapshot before making risky changes';

  const prdCompass: DashboardPrdCompass = input.docHealth
    ? {
        hasPrd: input.docHealth.docs['PRD.md'].status !== 'missing',
        done: input.docHealth.prdProgress.done,
        total: input.docHealth.prdProgress.total,
        percent: input.docHealth.prdProgress.percent,
        nextTask: input.docHealth.prdProgress.nextTask,
        docs: [
          { fileName: 'PRD.md', shortLabel: 'PRD', status: input.docHealth.docs['PRD.md'].status },
          {
            fileName: 'ARCHITECTURE.md',
            shortLabel: 'ARCH',
            status: input.docHealth.docs['ARCHITECTURE.md'].status,
          },
          {
            fileName: 'README.md',
            shortLabel: 'README',
            status: input.docHealth.docs['README.md'].status,
          },
          {
            fileName: 'AGENTS.md',
            shortLabel: 'AGENTS',
            status: input.docHealth.docs['AGENTS.md'].status,
          },
        ],
      }
    : {
        hasPrd: false,
        done: 0,
        total: 0,
        percent: 0,
        nextTask: null,
        docs: [
          { fileName: 'PRD.md', shortLabel: 'PRD', status: 'missing' },
          { fileName: 'ARCHITECTURE.md', shortLabel: 'ARCH', status: 'missing' },
          { fileName: 'README.md', shortLabel: 'README', status: 'missing' },
          {
            fileName: 'AGENTS.md',
            shortLabel: 'AGENTS',
            status: input.hasAgentsMd ? 'ready' : 'missing',
          },
        ],
      };

  const setupCards = buildSetupGuardCards({
    locale,
    isGitRepo: input.isGitRepo,
    isEnvIgnored: input.isEnvIgnored,
    criticalSecretsCount: input.criticalSecretsCount ?? 0,
    hasEditorConfig: input.hasEditorConfig ?? input.hasWorkspaceQuality !== false,
    hasGitignore: input.hasGitignore ?? (input.isEnvIgnored || input.hasWorkspaceQuality !== false),
    hasVscodeSettings: input.hasVscodeSettings ?? input.hasWorkspaceQuality !== false,
    hasVscodeExtensions: input.hasVscodeExtensions ?? input.hasWorkspaceQuality !== false,
    hasLefthookConfig: input.hasLefthookConfig ?? true,
    hasLefthookBinary: input.hasLefthookBinary ?? true,
    hasGitleaksBinary: input.hasGitleaksBinary ?? true,
    lefthookInstallCommand: input.lefthookInstallCommand ?? 'brew install lefthook',
    gitleaksInstallCommand: input.gitleaksInstallCommand ?? 'brew install gitleaks',
    hasLaunchConfig: input.hasLaunchConfig,
    hasGithubWorkflow: input.hasGithubWorkflow,
    hasDetectableCiScripts: input.hasDetectableCiScripts,
    hasReleaseGuard: input.hasReleaseGuard,
    hasRemoteOrigin: input.hasRemoteOrigin,
    hasDependabotConfig: input.hasDependabotConfig ?? true,
    hasGhBinary: input.hasGhBinary ?? true,
    ghInstallCommand: input.ghInstallCommand ?? 'brew install gh',
    hasAgentsMd: input.hasAgentsMd,
    pendingAgentsRuleCount: input.pendingAgentsRuleCount,
  });

  return {
    locale,
    blast: computeBlastState(input),
    git: {
      isGitRepo: input.isGitRepo,
      hasRemoteOrigin: input.hasRemoteOrigin,
      snapshotLabel,
      snapshotTooltip,
    },
    prdCompass,
    setupActions: computeSetupActions(input),
    setupCards,
  };
}
