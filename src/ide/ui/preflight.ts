import { type MessageKey, t } from '../../core/i18n';

export interface ManualPreflightDefinition {
  id: string;
  labelKey: MessageKey;
}

export interface AutoPreflightItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface ManualPreflightItem {
  id: string;
  label: string;
  checked: boolean;
}

export type PreflightStateMap = Record<string, boolean>;

export const MANUAL_PREFLIGHT_ITEMS: readonly ManualPreflightDefinition[] = [
  {
    id: 'env-separated',
    labelKey: 'preflight.manual.envSeparated',
  },
  {
    id: 'api-spend-limits',
    labelKey: 'preflight.manual.apiSpendLimits',
  },
  {
    id: 'empty-state-tests',
    labelKey: 'preflight.manual.emptyStateTests',
  },
  {
    id: 'db-backup-active',
    labelKey: 'preflight.manual.dbBackupActive',
  },
];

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
 * Checks whether `.gitignore` content ignores `.env` files.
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

export interface AutoPreflightInput {
  isGitRepo: boolean;
  gitignoreContent: string | null;
  criticalSecretsCount: number;
  hasReleaseGuard?: boolean;
  hasLefthookConfig?: boolean;
  hasDependabotConfig?: boolean;
}

/**
 * Evaluates automatic local Pre-flight checks.
 */
export function evaluateAutoPreflightChecks(input: AutoPreflightInput): AutoPreflightItem[] {
  const envIgnored =
    input.gitignoreContent !== null && isEnvIgnoredInGitignore(input.gitignoreContent);

  const items: AutoPreflightItem[] = [
    {
      id: 'git-initialized',
      label: t('preflight.auto.git.label'),
      passed: input.isGitRepo,
      detail: input.isGitRepo ? t('preflight.auto.git.pass') : t('preflight.auto.git.fail'),
    },
    {
      id: 'env-in-gitignore',
      label: t('preflight.auto.gitignore.label'),
      passed: envIgnored,
      detail: envIgnored ? t('preflight.auto.gitignore.pass') : t('preflight.auto.gitignore.fail'),
    },
    {
      id: 'no-critical-secrets',
      label: t('preflight.auto.secrets.label'),
      passed: input.criticalSecretsCount === 0,
      detail:
        input.criticalSecretsCount === 0
          ? t('preflight.auto.secrets.pass')
          : t('preflight.auto.secrets.fail', { count: input.criticalSecretsCount }),
    },
  ];

  if (input.hasReleaseGuard !== undefined) {
    items.push({
      id: 'release-changelog-guard',
      label: t('preflight.auto.release.label'),
      passed: input.hasReleaseGuard,
      detail: input.hasReleaseGuard
        ? t('preflight.auto.release.pass')
        : t('preflight.auto.release.fail'),
    });
  }

  if (input.hasLefthookConfig !== undefined) {
    items.push({
      id: 'lefthook-hooks',
      label: t('preflight.auto.lefthook.label'),
      passed: input.hasLefthookConfig,
      detail: input.hasLefthookConfig
        ? t('preflight.auto.lefthook.pass')
        : t('preflight.auto.lefthook.fail'),
    });
  }

  if (input.hasDependabotConfig !== undefined) {
    items.push({
      id: 'dependabot-config',
      label: t('preflight.auto.dependabot.label'),
      passed: input.hasDependabotConfig,
      detail: input.hasDependabotConfig
        ? t('preflight.auto.dependabot.pass')
        : t('preflight.auto.dependabot.fail'),
    });
  }

  return items;
}

/**
 * Returns a new state map with the given manual checklist item toggled.
 */
export function toggleManualPreflightState(
  currentState: PreflightStateMap,
  itemId: string,
): PreflightStateMap {
  return {
    ...currentState,
    [itemId]: !(currentState[itemId] ?? false),
  };
}

/**
 * Builds the resolved list of manual Pre-flight items from persisted state.
 */
export function buildManualPreflightItems(state: PreflightStateMap): ManualPreflightItem[] {
  return MANUAL_PREFLIGHT_ITEMS.map((def) => ({
    id: def.id,
    label: t(def.labelKey),
    checked: Boolean(state[def.id]),
  }));
}
