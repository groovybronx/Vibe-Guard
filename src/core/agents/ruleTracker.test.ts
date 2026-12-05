import { describe, expect, it } from 'vitest';
import {
  createInitialTrackerState,
  deriveRecommendedRules,
  getPendingRuleCount,
  markRulesSynced,
  recordOccurrence,
} from './ruleTracker';

describe('ruleTracker', () => {
  it('ignores single occurrences below threshold and emits rule when count reaches 2', () => {
    let state = createInitialTrackerState();
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'secrets/public-env-exposure' }, 100);

    expect(deriveRecommendedRules(state, 'en', 2)).toHaveLength(0);
    expect(getPendingRuleCount(state, 'en', 2)).toBe(0);

    state = recordOccurrence(state, { kind: 'radar', ruleId: 'secrets/public-env-exposure' }, 200);
    const rulesEn = deriveRecommendedRules(state, 'en', 2);
    expect(rulesEn).toHaveLength(1);
    expect(rulesEn[0]?.id).toBe('radar:secrets-public-env');
    expect(rulesEn[0]?.count).toBe(2);
    expect(rulesEn[0]?.text).toContain('NEXT_PUBLIC_');

    const rulesFr = deriveRecommendedRules(state, 'fr', 2);
    expect(rulesFr).toHaveLength(1);
    expect(rulesFr[0]?.text).toContain('NEXT_PUBLIC_');
  });

  it('deduplicates related cost-loop rules into a single project rule', () => {
    let state = createInitialTrackerState();
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'cost-loops/missing-deps' }, 100);
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'cost-loops/missing-deps' }, 200);
    state = recordOccurrence(
      state,
      { kind: 'radar', ruleId: 'cost-loops/mutated-dependency' },
      300,
    );
    state = recordOccurrence(
      state,
      { kind: 'radar', ruleId: 'cost-loops/mutated-dependency' },
      400,
    );

    const rules = deriveRecommendedRules(state, 'en', 2);
    expect(rules).toHaveLength(1);
    expect(rules[0]?.id).toBe('radar:cost-loops');
    expect(rules[0]?.count).toBe(4);
  });

  it('sums occurrences across rules sharing the same template before applying threshold', () => {
    let state = createInitialTrackerState();
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'cost-loops/missing-deps' }, 100);
    state = recordOccurrence(
      state,
      { kind: 'radar', ruleId: 'cost-loops/mutated-dependency' },
      200,
    );

    const rules = deriveRecommendedRules(state, 'en', 2);
    expect(rules).toHaveLength(1);
    expect(rules[0]?.id).toBe('radar:cost-loops');
    expect(rules[0]?.count).toBe(2);
    expect(getPendingRuleCount(state, 'en', 2)).toBe(1);
  });

  it('tracks pending rule counts and updates syncedRuleIds cleanly', () => {
    let state = createInitialTrackerState();
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'cost-loops/missing-deps' }, 10);
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'cost-loops/missing-deps' }, 20);

    expect(getPendingRuleCount(state, 'en', 2)).toBe(1);

    const rules = deriveRecommendedRules(state, 'en', 2);
    state = markRulesSynced(state, rules);

    expect(getPendingRuleCount(state, 'en', 2)).toBe(0);
  });
});
