export type TrackerLocale = 'en' | 'fr';

export type TrackerCategory = 'radar' | 'terminal' | 'architecture';

export interface TrackedOccurrence {
  key: string;
  category: TrackerCategory;
  count: number;
  lastSeenAt: number;
}

export interface RuleTrackerState {
  version: 1;
  occurrences: Record<string, TrackedOccurrence>;
  syncedRuleIds: string[];
}

export type TrackerEvent =
  | {
      kind: 'radar';
      ruleId: string;
    }
  | {
      kind: 'terminal';
      command: string;
      exitCode: number;
      output: string;
    }
  | {
      kind: 'architecture';
      cycleCount: number;
    };

export interface RecommendedRule {
  id: string;
  category: TrackerCategory;
  count: number;
  text: string;
}

interface RuleTemplate {
  id: string;
  en: string;
  fr: string;
}

const HARDCODED_SECRET_TEMPLATE: RuleTemplate = {
  id: 'radar:secrets-hardcoded',
  en: 'Never hardcode API keys, tokens, or private keys in source files; load them from server-side environment variables.',
  fr: "Ne jamais coder en dur de clés API, tokens ou clés privées dans le code source ; les charger côté serveur via variables d'environnement.",
};

const RADAR_RULE_TEMPLATES: Record<string, RuleTemplate> = {
  'secrets/openai-key': HARDCODED_SECRET_TEMPLATE,
  'secrets/stripe-key': HARDCODED_SECRET_TEMPLATE,
  'secrets/anthropic-key': HARDCODED_SECRET_TEMPLATE,
  'secrets/aws-access-key': HARDCODED_SECRET_TEMPLATE,
  'secrets/private-key': HARDCODED_SECRET_TEMPLATE,
  'secrets/public-env-exposure': {
    id: 'radar:secrets-public-env',
    en: 'Never expose secret credentials via public client prefixes (NEXT_PUBLIC_*, VITE_*); keep secrets strictly server-side.',
    fr: 'Ne jamais exposer de secrets via des préfixes publics client (NEXT_PUBLIC_*, VITE_*) ; garder les secrets strictement côté serveur.',
  },
  'cost-loops/missing-deps': {
    id: 'radar:cost-loops',
    en: 'Always declare complete dependency arrays in React useEffect hooks and guard network/LLM calls against infinite re-render loops.',
    fr: 'Toujours déclarer des tableaux de dépendances complets dans React useEffect et protéger les appels réseau/LLM contre les boucles infinies.',
  },
  'cost-loops/mutated-dependency': {
    id: 'radar:cost-loops',
    en: 'Always declare complete dependency arrays in React useEffect hooks and guard network/LLM calls against infinite re-render loops.',
    fr: 'Toujours déclarer des tableaux de dépendances complets dans React useEffect et protéger les appels réseau/LLM contre les boucles infinies.',
  },
  'security/permissive-cors': {
    id: 'radar:permissive-cors',
    en: "Never configure wildcard CORS (origin: '*' or Access-Control-Allow-Origin: '*'); restrict allowed origins explicitly.",
    fr: "Ne jamais configurer de CORS générique ('*') ; restreindre explicitement les origines autorisées.",
  },
  'security/unprotected-mutative-route': {
    id: 'radar:unprotected-mutative-route',
    en: 'Always enforce authentication and authorization checks on mutative API routes (POST, PUT, PATCH, DELETE) before processing requests.',
    fr: "Toujours vérifier l'authentification et les autorisations sur les routes API mutatives (POST, PUT, PATCH, DELETE) avant traitement.",
  },
  'security/sensitive-console-log': {
    id: 'radar:sensitive-console-log',
    en: 'Never log sensitive data (passwords, tokens, API keys, credentials) with console.log.',
    fr: 'Ne jamais journaliser de données sensibles (mots de passe, tokens, clés API, identifiants) avec console.log.',
  },
};

const TERMINAL_RULE_TEMPLATES: Record<string, RuleTemplate> = {
  'terminal:module-not-found': {
    id: 'terminal:module-not-found',
    en: 'Verify relative import paths, file extensions, and installed packages when adding or moving modules to prevent ERR_MODULE_NOT_FOUND.',
    fr: "Vérifier les chemins d'import relatifs, les extensions de fichiers et les paquets installés lors de l'ajout ou du déplacement de modules (éviter ERR_MODULE_NOT_FOUND).",
  },
  'terminal:ts-error': {
    id: 'terminal:ts-error',
    en: 'Run typecheck (tsc --noEmit) after edits and resolve all TypeScript type errors before completing a task.',
    fr: 'Exécuter le typecheck (tsc --noEmit) après modification et corriger toutes les erreurs TypeScript avant de terminer.',
  },
  'terminal:typecheck': {
    id: 'terminal:typecheck',
    en: 'Run typecheck (tsc --noEmit) after edits and resolve all TypeScript type errors before completing a task.',
    fr: 'Exécuter le typecheck (tsc --noEmit) après modification et corriger toutes les erreurs TypeScript avant de terminer.',
  },
  'terminal:lint': {
    id: 'terminal:lint',
    en: 'Run the project linter after code changes and fix all lint errors and warnings.',
    fr: 'Exécuter le linter du projet après chaque modification et corriger toutes les erreurs ou avertissements.',
  },
  'terminal:test': {
    id: 'terminal:test',
    en: 'Run the test suite after changes and ensure all tests pass without regressions.',
    fr: 'Exécuter la suite de tests après chaque modification et vérifier que tous les tests passent sans régression.',
  },
  'terminal:build': {
    id: 'terminal:build',
    en: 'Verify the project build succeeds after structural or dependency changes.',
    fr: 'Vérifier que le build du projet réussit après toute modification structurelle ou de dépendance.',
  },
};

const ARCH_CYCLE_TEMPLATE: RuleTemplate = {
  id: 'architecture:dependency-cycle',
  en: 'Avoid circular dependencies between modules; extract shared types or helpers into a lower-level module.',
  fr: 'Éviter les dépendances circulaires entre modules ; extraire les types ou utilitaires partagés dans un module de niveau inférieur.',
};

/**
 * Creates a fresh, empty RuleTrackerState suitable for JSON persistence in workspaceState.
 */
export function createInitialTrackerState(): RuleTrackerState {
  return {
    version: 1,
    occurrences: {},
    syncedRuleIds: [],
  };
}

/**
 * Normalizes a terminal failure command and output into a stable occurrence key.
 */
export function normalizeTerminalFailureKey(command: string, output: string): string {
  const cmdLower = command.toLowerCase();
  const out = output;

  if (/ERR_MODULE_NOT_FOUND|Cannot find module/i.test(out)) {
    return 'terminal:module-not-found';
  }
  if (/\bTS\d{4}\b/.test(out)) {
    return 'terminal:ts-error';
  }
  if (/\b(typecheck|tsc)\b/.test(cmdLower)) {
    return 'terminal:typecheck';
  }
  if (/\b(lint|eslint|biome)\b/.test(cmdLower)) {
    return 'terminal:lint';
  }
  if (/\b(test|vitest|jest|pytest|mocha)\b/.test(cmdLower)) {
    return 'terminal:test';
  }
  if (/\b(build|vite build|next build|webpack|esbuild|tsc -b)\b/.test(cmdLower)) {
    return 'terminal:build';
  }

  return 'terminal:command-failed';
}

function resolveEventKey(event: TrackerEvent): { key: string; category: TrackerCategory } | null {
  if (event.kind === 'radar') {
    const trimmed = event.ruleId.trim();
    if (!trimmed) {
      return null;
    }
    return { key: `radar:${trimmed}`, category: 'radar' };
  }

  if (event.kind === 'terminal') {
    if (event.exitCode === 0) {
      return null;
    }
    return {
      key: normalizeTerminalFailureKey(event.command, event.output),
      category: 'terminal',
    };
  }

  if (event.cycleCount <= 0) {
    return null;
  }
  return { key: 'architecture:dependency-cycle', category: 'architecture' };
}

/**
 * Records a single occurrence in the tracker state and returns the updated state.
 */
export function recordOccurrence(
  state: RuleTrackerState,
  event: TrackerEvent,
  now: number = Date.now(),
): RuleTrackerState {
  const resolved = resolveEventKey(event);
  if (!resolved) {
    return state;
  }

  const prev = state.occurrences[resolved.key];
  const nextCount = (prev?.count ?? 0) + 1;

  return {
    version: 1,
    occurrences: {
      ...state.occurrences,
      [resolved.key]: {
        key: resolved.key,
        category: resolved.category,
        count: nextCount,
        lastSeenAt: now,
      },
    },
    syncedRuleIds: [...state.syncedRuleIds],
  };
}

function getTemplateForOccurrence(occ: TrackedOccurrence): RuleTemplate | null {
  if (occ.category === 'radar') {
    const ruleId = occ.key.replace(/^radar:/, '');
    if (RADAR_RULE_TEMPLATES[ruleId]) {
      return RADAR_RULE_TEMPLATES[ruleId];
    }
    if (ruleId.startsWith('secrets/')) {
      return HARDCODED_SECRET_TEMPLATE;
    }
    return null;
  }

  if (occ.category === 'terminal') {
    return TERMINAL_RULE_TEMPLATES[occ.key] ?? null;
  }

  if (occ.key === 'architecture:dependency-cycle') {
    return ARCH_CYCLE_TEMPLATE;
  }

  return null;
}

/**
 * Derives deduplicated, actionable project rules from tracked occurrences that reached `threshold`.
 */
export function deriveRecommendedRules(
  state: RuleTrackerState,
  locale: TrackerLocale,
  threshold: number = 2,
): RecommendedRule[] {
  const effectiveThreshold = Math.max(1, threshold);
  const byRuleId = new Map<string, RecommendedRule>();

  for (const occ of Object.values(state.occurrences)) {
    if (occ.count < effectiveThreshold) {
      continue;
    }
    const template = getTemplateForOccurrence(occ);
    if (!template) {
      continue;
    }

    const text = locale === 'fr' ? template.fr : template.en;
    const existing = byRuleId.get(template.id);
    if (existing) {
      existing.count = Math.max(existing.count, occ.count);
    } else {
      byRuleId.set(template.id, {
        id: template.id,
        category: occ.category,
        count: occ.count,
        text,
      });
    }
  }

  return Array.from(byRuleId.values()).sort((a, b) => {
    if (b.count !== a.count) {
      return b.count - a.count;
    }
    return a.id.localeCompare(b.id);
  });
}

/**
 * Returns the number of derived rules that have not yet been synced into AGENTS.md.
 */
export function getPendingRuleCount(
  state: RuleTrackerState,
  locale: TrackerLocale,
  threshold: number = 2,
): number {
  const syncedSet = new Set(state.syncedRuleIds);
  const derived = deriveRecommendedRules(state, locale, threshold);
  return derived.filter((rule) => !syncedSet.has(rule.id)).length;
}

/**
 * Marks the provided rules as synced in the tracker state.
 */
export function markRulesSynced(
  state: RuleTrackerState,
  rules: readonly RecommendedRule[],
): RuleTrackerState {
  const merged = new Set(state.syncedRuleIds);
  for (const rule of rules) {
    merged.add(rule.id);
  }
  return {
    version: 1,
    occurrences: { ...state.occurrences },
    syncedRuleIds: Array.from(merged).sort(),
  };
}
