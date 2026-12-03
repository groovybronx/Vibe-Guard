import { describe, expect, it } from 'vitest';
import {
  createInitialTrackerState,
  deriveRecommendedRules,
  getPendingRuleCount,
  markRulesSynced,
  normalizeTerminalFailureKey,
  recordOccurrence,
} from './ruleTracker';

describe('ruleTracker', () => {
  it('ignores single occurrences below threshold and emits rule when count reaches 2', () => {
    let state = createInitialTrackerState();
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'security/permissive-cors' }, 100);

    expect(deriveRecommendedRules(state, 'en', 2)).toHaveLength(0);
    expect(getPendingRuleCount(state, 'en', 2)).toBe(0);

    state = recordOccurrence(state, { kind: 'radar', ruleId: 'security/permissive-cors' }, 200);
    const rulesEn = deriveRecommendedRules(state, 'en', 2);
    expect(rulesEn).toHaveLength(1);
    expect(rulesEn[0]?.id).toBe('radar:permissive-cors');
    expect(rulesEn[0]?.count).toBe(2);
    expect(rulesEn[0]?.text).toContain('CORS');

    const rulesFr = deriveRecommendedRules(state, 'fr', 2);
    expect(rulesFr).toHaveLength(1);
    expect(rulesFr[0]?.text).toContain('CORS');
  });

  it('deduplicates related radar rules into a single project rule', () => {
    let state = createInitialTrackerState();
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'secrets/openai-key' }, 100);
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'secrets/openai-key' }, 200);
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'secrets/stripe-key' }, 300);
    state = recordOccurrence(state, { kind: 'radar', ruleId: 'secrets/stripe-key' }, 400);

    const rules = deriveRecommendedRules(state, 'en', 2);
    expect(rules).toHaveLength(1);
    expect(rules[0]?.id).toBe('radar:secrets-hardcoded');
  });

  it('normalizes terminal failure patterns and derives terminal & architecture rules', () => {
    expect(
      normalizeTerminalFailureKey('node dist/index.js', 'Error [ERR_MODULE_NOT_FOUND]: ...'),
    ).toBe('terminal:module-not-found');
    expect(normalizeTerminalFailureKey('npx tsc', 'src/a.ts(1,1): error TS2322: Type string')).toBe(
      'terminal:ts-error',
    );
    expect(normalizeTerminalFailureKey('npm run lint', 'eslint failed')).toBe('terminal:lint');
    expect(normalizeTerminalFailureKey('npm test', 'vitest failed')).toBe('terminal:test');
    expect(normalizeTerminalFailureKey('npm run build', 'build failed')).toBe('terminal:build');

    let state = createInitialTrackerState();
    state = recordOccurrence(
      state,
      { kind: 'terminal', command: 'npm run typecheck', exitCode: 1, output: 'error TS2304' },
      100,
    );
    state = recordOccurrence(
      state,
      { kind: 'terminal', command: 'npm run typecheck', exitCode: 1, output: 'error TS2304' },
      200,
    );
    state = recordOccurrence(state, { kind: 'architecture', cycleCount: 2 }, 300);
    state = recordOccurrence(state, { kind: 'architecture', cycleCount: 1 }, 400);

    const rulesFr = deriveRecommendedRules(state, 'fr', 2);
    expect(rulesFr.map((r) => r.id)).toEqual([
      'architecture:dependency-cycle',
      'terminal:ts-error',
    ]);
    expect(rulesFr[0]?.text).toContain('circulaires');
    expect(rulesFr[1]?.text).toContain('TypeScript');
  });

  it('tracks pending rule counts and updates syncedRuleIds cleanly', () => {
    let state = createInitialTrackerState();
    state = recordOccurrence(
      state,
      { kind: 'radar', ruleId: 'security/sensitive-console-log' },
      10,
    );
    state = recordOccurrence(
      state,
      { kind: 'radar', ruleId: 'security/sensitive-console-log' },
      20,
    );

    expect(getPendingRuleCount(state, 'en', 2)).toBe(1);

    const rules = deriveRecommendedRules(state, 'en', 2);
    state = markRulesSynced(state, rules);

    expect(getPendingRuleCount(state, 'en', 2)).toBe(0);
  });
});
