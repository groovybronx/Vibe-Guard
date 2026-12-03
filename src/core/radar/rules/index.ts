import { checkClientEnvExposure, type RadarRule } from './clientEnvExposure';
import { checkCostLoops } from './costLoops';

export type { RadarRule, RadarRuleInput } from './clientEnvExposure';

/**
 * Registry of focused vibecoding Radar rules (complementary to linters, Gitleaks, and CodeQL).
 */
export const ACTIVE_RULES: readonly RadarRule[] = [checkClientEnvExposure, checkCostLoops];
