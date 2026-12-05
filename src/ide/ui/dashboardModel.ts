import type { DocStatus, WorkspaceDocHealth } from '../../core/docs/docHealth';
import {
  buildSetupGuardCards,
  type SetupGuardActionTarget,
  type SetupGuardCard,
} from '../../core/setup/setupGuard';
import type { BlastRadiusReport, SnapshotMeta } from '../../core/types';

export type DashboardLocale = 'en' | 'fr';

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
    setupCards,
  };
}
