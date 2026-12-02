import { checkCostLoops } from './costLoops';
import { checkSecrets, type RadarRule } from './secrets';
import { checkSecurity } from './security';

export type { RadarRule, RadarRuleInput } from './secrets';

/**
 * Registry of all active V1 Radar rules.
 */
export const ACTIVE_RULES: readonly RadarRule[] = [checkSecrets, checkCostLoops, checkSecurity];
