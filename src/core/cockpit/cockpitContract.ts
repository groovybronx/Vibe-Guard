import type { SetupGuardActionTarget } from '../setup/setupGuard';

/**
 * Single source of truth for all deterministic VibeGuard Cockpit actions
 * shared between the MCP Server schema, the MCP App UI, and the Core dispatcher.
 */
export const COCKPIT_ACTION_NAMES = [
  'createSnapshot',
  'rollbackLatest',
  'initGit',
  'protectEnv',
  'applyQuality',
  'setupLefthook',
  'setupCi',
  'setupRelease',
  'setupDebug',
  'syncAgents',
  'githubSecurity',
  'scanRadar',
] as const;

export type CockpitActionName = (typeof COCKPIT_ACTION_NAMES)[number];

/**
 * Maps Setup Guard UI action targets to executable MCP Cockpit actions.
 * Targets that require interactive CLI installation or chat prompts are omitted (`null`).
 */
export const SETUP_TARGET_TO_COCKPIT_ACTION: Partial<
  Record<SetupGuardActionTarget, CockpitActionName>
> = {
  initGit: 'initGit',
  protectEnv: 'protectEnv',
  initWorkspaceQuality: 'applyQuality',
  initLefthook: 'setupLefthook',
  initGithubWorkflow: 'setupCi',
  initReleaseGuard: 'setupRelease',
  initDebugConfig: 'setupDebug',
  syncAgentsMd: 'syncAgents',
  configureGithubSecurity: 'githubSecurity',
  scanRadar: 'scanRadar',
};

/**
 * Resolves a Setup Guard action target to its corresponding Cockpit action name, or `null`.
 */
export function mapSetupTargetToCockpitAction(
  target: SetupGuardActionTarget,
): CockpitActionName | null {
  return SETUP_TARGET_TO_COCKPIT_ACTION[target] ?? null;
}
