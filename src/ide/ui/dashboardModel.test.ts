import { describe, expect, it } from 'vitest';
import { STACK_PROFILES } from '../../core/stacks/stackRegistry';
import {
  buildDashboardState,
  type DashboardModelInput,
  mapSetupActionTargetToCommand,
} from './dashboardModel';

function createBaseInput(overrides: Partial<DashboardModelInput> = {}): DashboardModelInput {
  return {
    locale: 'en',
    isGitRepo: true,
    hasRemoteOrigin: true,
    hasLaunchConfig: true,
    hasGithubWorkflow: true,
    hasDetectableCiScripts: true,
    hasReleaseGuard: true,
    isEnvIgnored: true,
    hasAgentsMd: true,
    pendingAgentsRuleCount: 0,
    latestSnapshot: {
      id: 'snap-1',
      ref: 'refs/vibeguard/snapshots/snap-1',
      createdAt: 1_764_720_000_000,
      message: 'Before refactor',
      filesCount: 2,
    },
    blastRadius: {
      changedFiles: 0,
      addedLines: 0,
      deletedLines: 0,
      sensitiveFilesTouched: [],
      level: 'safe',
      timestamp: 1_764_720_000_000,
    },
    ...overrides,
  };
}

describe('dashboardModel', () => {
  it('hides Setup Guard completely when everything is configured and no rules are pending', () => {
    const state = buildDashboardState(createBaseInput());
    expect(state.setupActions).toEqual([]);
    expect(state.setupCards.every((c) => c.status === 'ok')).toBe(true);
    expect(state.blast.level).toBe('ok');
    expect(state.blast.fillPercent).toBe(0);
  });

  it('maps Setup Guard targets including integrated terminal CLI installs', () => {
    expect(mapSetupActionTargetToCommand('installLefthookCli')).toEqual({
      command: 'vibeguard.installCliTool',
      arg: 'lefthook',
    });
    expect(mapSetupActionTargetToCommand('installGitleaksCli')).toEqual({
      command: 'vibeguard.installCliTool',
      arg: 'gitleaks',
    });
    expect(mapSetupActionTargetToCommand('installGhCli')).toEqual({
      command: 'vibeguard.installCliTool',
      arg: 'gh',
    });
  });

  it('computes Blast Radius fill percentage, level, and sensitive files accurately', () => {
    const warningState = buildDashboardState(
      createBaseInput({
        blastRadius: {
          changedFiles: 6,
          addedLines: 40,
          deletedLines: 20,
          sensitiveFilesTouched: ['.env'],
          level: 'warning',
          timestamp: 1_764_720_000_000,
        },
      }),
    );
    expect(warningState.blast.level).toBe('warning');
    expect(warningState.blast.fillPercent).toBe(60);
    expect(warningState.blast.sensitiveFilesTouched).toEqual(['.env']);

    const criticalState = buildDashboardState(
      createBaseInput({
        locale: 'fr',
        blastRadius: {
          changedFiles: 12,
          addedLines: 100,
          deletedLines: 600,
          sensitiveFilesTouched: [],
          level: 'critical',
          timestamp: 1_764_720_000_000,
        },
      }),
    );
    expect(criticalState.blast.level).toBe('critical');
    expect(criticalState.blast.fillPercent).toBe(100);
    expect(criticalState.blast.label).toBe('Critique');
  });

  it('filters Setup Guard actions strictly to missing items and pending AGENTS.md rules', () => {
    const state = buildDashboardState(
      createBaseInput({
        locale: 'fr',
        isEnvIgnored: false,
        hasLaunchConfig: false,
        pendingAgentsRuleCount: 2,
      }),
    );

    expect(state.setupActions.map((a) => a.id)).toEqual([
      'protectEnv',
      'initDebugConfig',
      'syncAgentsMd',
    ]);
    expect(state.setupActions[2]?.badge).toBe('2');
    expect(state.setupActions[2]?.description).toContain('2 nouvelle(s) règle(s)');
  });

  it('surfaces inactive git state and hides remote-dependent setup actions', () => {
    const state = buildDashboardState(
      createBaseInput({
        isGitRepo: false,
        blastRadius: null,
        latestSnapshot: null,
      }),
    );

    expect(state.blast.level).toBe('inactive');
    expect(state.blast.fillPercent).toBe(0);
    expect(state.setupActions.some((a) => a.id === 'initGit')).toBe(true);
    expect(state.setupActions.some((a) => a.id === 'initGithubRepo')).toBe(false);
    expect(state.setupActions.some((a) => a.id === 'initReleaseGuard')).toBe(false);
  });

  it('shows initReleaseGuard only when Git + remote exist and release-please is missing', () => {
    const missingRelease = buildDashboardState(
      createBaseInput({
        isGitRepo: true,
        hasRemoteOrigin: true,
        hasReleaseGuard: false,
      }),
    );
    expect(missingRelease.setupActions.map((a) => a.id)).toEqual(['initReleaseGuard']);

    const noRemote = buildDashboardState(
      createBaseInput({
        isGitRepo: true,
        hasRemoteOrigin: false,
        hasReleaseGuard: false,
      }),
    );
    expect(noRemote.setupActions.some((a) => a.id === 'initReleaseGuard')).toBe(false);
  });

  it('shows Jalon 2 setup actions (quality, lefthook, github security) only when missing', () => {
    const missing = buildDashboardState(
      createBaseInput({
        isGitRepo: true,
        hasRemoteOrigin: true,
        hasWorkspaceQuality: false,
        hasLefthookConfig: false,
        hasDependabotConfig: false,
      }),
    );
    expect(missing.setupActions.map((a) => a.id)).toEqual([
      'initWorkspaceQuality',
      'initLefthook',
      'configureGithubSecurity',
    ]);

    const configured = buildDashboardState(
      createBaseInput({
        isGitRepo: true,
        hasRemoteOrigin: true,
        hasWorkspaceQuality: true,
        hasLefthookConfig: true,
        hasDependabotConfig: true,
      }),
    );
    expect(configured.setupActions).toEqual([]);
  });

  it('maps docHealth into prdCompass progress and doc status badges', () => {
    const state = buildDashboardState(
      createBaseInput({
        docHealth: {
          phase: 'in-progress',
          isGitRepo: true,
          hasEditorConfig: true,
          hasLefthook: true,
          stacks: { primary: STACK_PROFILES.node, all: [STACK_PROFILES.node], isPolyglot: false },
          docs: {
            'PRD.md': { fileName: 'PRD.md', status: 'ready', lineCount: 40 },
            'ARCHITECTURE.md': { fileName: 'ARCHITECTURE.md', status: 'skeleton', lineCount: 2 },
            'README.md': { fileName: 'README.md', status: 'ready', lineCount: 25 },
            'AGENTS.md': { fileName: 'AGENTS.md', status: 'missing', lineCount: 0 },
            'CHANGELOG.md': { fileName: 'CHANGELOG.md', status: 'missing', lineCount: 0 },
          },
          prdProgress: {
            total: 4,
            done: 3,
            percent: 75,
            milestones: [],
            nextTask: 'Ship Jalon 3',
          },
        },
      }),
    );

    expect(state.prdCompass.hasPrd).toBe(true);
    expect(state.prdCompass.done).toBe(3);
    expect(state.prdCompass.total).toBe(4);
    expect(state.prdCompass.percent).toBe(75);
    expect(state.prdCompass.nextTask).toBe('Ship Jalon 3');
    expect(state.prdCompass.docs.map((d) => `${d.shortLabel}:${d.status}`)).toEqual([
      'PRD:ready',
      'ARCH:skeleton',
      'README:ready',
      'AGENTS:missing',
    ]);
  });
});
