export interface ManualPreflightDefinition {
  id: string;
  label: string;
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
    label: "Variables d'environnement séparées (dev / prod)",
  },
  {
    id: 'api-spend-limits',
    label: 'Limites de dépenses API configurées',
  },
  {
    id: 'empty-state-tests',
    label: 'Tests sur état vide effectués',
  },
  {
    id: 'db-backup-active',
    label: 'Sauvegarde base de données active',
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
}

/**
 * Evaluates automatic local Pre-flight checks.
 */
export function evaluateAutoPreflightChecks(input: AutoPreflightInput): AutoPreflightItem[] {
  const envIgnored =
    input.gitignoreContent !== null && isEnvIgnoredInGitignore(input.gitignoreContent);

  return [
    {
      id: 'git-initialized',
      label: 'Dépôt Git initialisé',
      passed: input.isGitRepo,
      detail: input.isGitRepo
        ? 'Dépôt Git actif'
        : 'Initialisez Git pour activer les snapshots et le Blast Radius',
    },
    {
      id: 'env-in-gitignore',
      label: '.env présent dans .gitignore',
      passed: envIgnored,
      detail: envIgnored
        ? 'Les fichiers .env sont exclus du suivi Git'
        : 'Ajoutez .env* dans .gitignore pour éviter toute fuite',
    },
    {
      id: 'no-critical-secrets',
      label: 'Aucun secret critique détecté par le Radar',
      passed: input.criticalSecretsCount === 0,
      detail:
        input.criticalSecretsCount === 0
          ? 'Aucune clé ou fuite critique active'
          : `${input.criticalSecretsCount} secret(s) critique(s) détecté(s)`,
    },
  ];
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
    label: def.label,
    checked: Boolean(state[def.id]),
  }));
}
