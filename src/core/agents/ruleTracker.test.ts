import { describe, expect, it } from 'vitest';
import { createInitialTrackerState, deriveRecommendedRules, recordOccurrence } from './ruleTracker';

describe('ruleTracker', () => {
  it('ignores single occurrences below threshold and emits rule when count reaches 2', () => {
    let state = createInitialTrackerState();
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'secrets/public-env-exposure' }, 100);

    expect(deriveRecommendedRules(state, 2)).toHaveLength(0);

    state = recordOccurrence(state, { kind: 'radar', ruleId: 'secrets/public-env-exposure' }, 200);
    const rules = deriveRecommendedRules(state, 2);
    expect(rules).toHaveLength(1);
    expect(rules[0]?.id).toBe('radar:secrets-public-env');
    expect(rules[0]?.count).toBe(2);
    expect(rules[0]?.text).toContain('NEXT_PUBLIC_');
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

    const rules = deriveRecommendedRules(state, 2);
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

    const rules = deriveRecommendedRules(state, 2);
    expect(rules).toHaveLength(1);
    expect(rules[0]?.id).toBe('radar:cost-loops');
    expect(rules[0]?.count).toBe(2);
  });

  it('ignores blank or unknown ruleIds and sorts derived rules deterministically', () => {
    let state = createInitialTrackerState();
    state = recordOccurrence(state, { kind: 'radar', ruleId: '   ' }, 100);
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'unknown/rule' }, 110);
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'unknown/rule' }, 120);
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'secrets/public-env-exposure' }, 130);
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'secrets/public-env-exposure' }, 140);
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'cost-loops/missing-deps' }, 150);
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'cost-loops/missing-deps' }, 160);

    expect(Object.keys(state.occurrences)).not.toContain('radar:');
    const rules = deriveRecommendedRules(state, 2);
    expect(rules.map((r) => r.id)).toEqual(['radar:cost-loops', 'radar:secrets-public-env']);
  });
});
