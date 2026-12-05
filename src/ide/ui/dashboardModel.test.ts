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
  it('marks all Setup Guard cards ok when everything is configured and no rules are pending', () => {
    const state = buildDashboardState(createBaseInput());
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

  it('surfaces missing Setup Guard items and pending AGENTS.md rules in setupCards', () => {
    const state = buildDashboardState(
      createBaseInput({
        locale: 'fr',
        isEnvIgnored: false,
        hasLaunchConfig: false,
        pendingAgentsRuleCount: 2,
      }),
    );

    const pendingActionIds = state.setupCards
      .flatMap((card) => card.items)
      .filter((item) => item.status !== 'ok' && item.actionId)
      .map((item) => item.actionId);

    expect(pendingActionIds).toContain('protectEnv');
    expect(pendingActionIds).toContain('initDebugConfig');
    expect(pendingActionIds).toContain('syncAgentsMd');

    const agentsCard = state.setupCards.find((card) => card.id === 'agents-md');
    expect(agentsCard?.badge).toBe('2');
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
    const pendingActionIds = state.setupCards
      .flatMap((card) => card.items)
      .filter((item) => item.status !== 'ok' && item.actionId)
      .map((item) => item.actionId);
    expect(pendingActionIds).toContain('initGit');
    expect(pendingActionIds).not.toContain('initReleaseGuard');
  });

  it('shows initReleaseGuard only when Git + remote exist and release-please is missing', () => {
    const missingRelease = buildDashboardState(
      createBaseInput({
        isGitRepo: true,
        hasRemoteOrigin: true,
        hasReleaseGuard: false,
      }),
    );
    const missingActions = missingRelease.setupCards
      .flatMap((card) => card.items)
      .filter((item) => item.status !== 'ok' && item.actionId)
      .map((item) => item.actionId);
    expect(missingActions).toContain('initReleaseGuard');

    const noRemote = buildDashboardState(
      createBaseInput({
        isGitRepo: true,
        hasRemoteOrigin: false,
        hasReleaseGuard: false,
      }),
    );
    const noRemoteActions = noRemote.setupCards
      .flatMap((card) => card.items)
      .filter((item) => item.status !== 'ok' && item.actionId)
      .map((item) => item.actionId);
    expect(noRemoteActions).not.toContain('initReleaseGuard');
  });

  it('shows Jalon 2 setup cards (quality, lefthook, github security) only when missing', () => {
    const missing = buildDashboardState(
      createBaseInput({
        isGitRepo: true,
        hasRemoteOrigin: true,
        hasWorkspaceQuality: false,
        hasLefthookConfig: false,
        hasDependabotConfig: false,
      }),
    );
    const missingCardIds = missing.setupCards
      .filter((card) => card.status !== 'ok')
      .map((card) => card.id);
    expect(missingCardIds).toEqual(['quality-stack', 'git-hooks', 'github-security']);

    const configured = buildDashboardState(
      createBaseInput({
        isGitRepo: true,
        hasRemoteOrigin: true,
        hasWorkspaceQuality: true,
        hasLefthookConfig: true,
        hasDependabotConfig: true,
      }),
    );
    expect(configured.setupCards.every((card) => card.status === 'ok')).toBe(true);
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
