import { describe, expect, it } from 'vitest';
import { t } from './index';

describe('i18n messages', () => {
  it('returns English messages and interpolates parameters', () => {
    expect(t('snapshot.error.notRepo')).toBe(
      'The current workspace does not contain a Git repository.',
    );
    expect(t('radar.costLoops.mutatedDep.ruleDesc', { dep: 'messages' })).toBe(
      "Mutation of dependency 'messages' inside a useEffect containing a network call.",
    );
  });
});
