export type TrackerCategory = 'radar';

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

export interface TrackerEvent {
  kind: 'radar';
  ruleId: string;
}

export interface RecommendedRule {
  id: string;
  category: TrackerCategory;
  count: number;
  text: string;
}

interface RuleTemplate {
  id: string;
  text: string;
}

const RADAR_RULE_TEMPLATES: Record<string, RuleTemplate> = {
  'secrets/public-env-exposure': {
    id: 'radar:secrets-public-env',
    text: 'Never expose secret credentials via public client prefixes (NEXT_PUBLIC_*, VITE_*); keep secrets strictly server-side.',
  },
  'cost-loops/missing-deps': {
    id: 'radar:cost-loops',
    text: 'Always declare complete dependency arrays in React useEffect hooks and guard network/LLM calls against infinite re-render loops.',
  },
  'cost-loops/mutated-dependency': {
    id: 'radar:cost-loops',
    text: 'Always declare complete dependency arrays in React useEffect hooks and guard network/LLM calls against infinite re-render loops.',
  },
};

/**
 * Creates a fresh, empty RuleTrackerState suitable for JSON persistence.
 */
export function createInitialTrackerState(): RuleTrackerState {
  return {
    version: 1,
    occurrences: {},
    syncedRuleIds: [],
  };
}

function resolveEventKey(event: TrackerEvent): { key: string; category: TrackerCategory } | null {
  const trimmed = event.ruleId.trim();
  if (!trimmed) {
    return null;
  }
  return { key: `radar:${trimmed}`, category: 'radar' };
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
  const ruleId = occ.key.replace(/^radar:/, '');
  return RADAR_RULE_TEMPLATES[ruleId] ?? null;
}

/**
 * Derives deduplicated, actionable project rules from tracked occurrences whose combined
 * count for the same rule template reaches `threshold`.
 */
export function deriveRecommendedRules(
  state: RuleTrackerState,
  threshold: number = 2,
): RecommendedRule[] {
  const effectiveThreshold = Math.max(1, threshold);
  const byRuleId = new Map<string, RecommendedRule>();

  for (const occ of Object.values(state.occurrences)) {
    if (occ.count <= 0) {
      continue;
    }
    const template = getTemplateForOccurrence(occ);
    if (!template) {
      continue;
    }

    const existing = byRuleId.get(template.id);
    if (existing) {
      existing.count += occ.count;
    } else {
      byRuleId.set(template.id, {
        id: template.id,
        category: occ.category,
        count: occ.count,
        text: template.text,
      });
    }
  }

  return Array.from(byRuleId.values())
    .filter((rule) => rule.count >= effectiveThreshold)
    .sort((a, b) => {
      if (b.count !== a.count) {
        return b.count - a.count;
      }
      return a.id.localeCompare(b.id);
    });
}
