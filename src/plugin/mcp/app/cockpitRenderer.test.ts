import { describe, expect, it } from 'vitest';
import { DEFAULT_OVERSIZED_FILE_LINES } from '../../../core/hygiene/codeHygiene';
import { STACK_PROFILES } from '../../../core/stacks/stackRegistry';
import {
  buildFileUri,
  type CockpitUiState,
  escapeHtml,
  formatCompactPath,
  renderCockpitHtml,
  renderSetupHtml,
} from './cockpitRenderer';

function makeBaseSnapshot(overrides: Partial<CockpitUiState> = {}): CockpitUiState {
  return {
    workspaceRoot: '/Users/dev/projects/demo-app',
    projectName: 'demo-app',
    phase: 'in-progress',
    stacks: ['TypeScript'],
    docHealth: {
      phase: 'in-progress',
      isGitRepo: true,
      hasEditorConfig: true,
      hasLefthook: false,
      stacks: {
        primary: STACK_PROFILES.node,
        all: [STACK_PROFILES.node],
        isPolyglot: false,
      },
      docs: {
        'PRD.md': { fileName: 'PRD.md', status: 'ready', lineCount: 40 },
        'ARCHITECTURE.md': { fileName: 'ARCHITECTURE.md', status: 'ready', lineCount: 30 },
        'README.md': { fileName: 'README.md', status: 'skeleton', lineCount: 10 },
        'AGENTS.md': { fileName: 'AGENTS.md', status: 'missing', lineCount: 0 },
        'CHANGELOG.md': { fileName: 'CHANGELOG.md', status: 'missing', lineCount: 0 },
      },
      prdProgress: {
        total: 4,
        done: 2,
        percent: 50,
        milestones: [],
        nextTask: 'Build MCP Cockpit',
      },
      activePlanPath: null,
      activePlanWarnings: [],
      structureWarningsCount: 0,
      codeHygiene: {
        oversizedFiles: [],
        scannedFiles: 3,
        truncated: false,
        thresholdLines: DEFAULT_OVERSIZED_FILE_LINES,
      },
    },
    isGitRepo: true,
    hasRemoteOrigin: false,
    hasDependabot: false,
    blastRadius: {
      level: 'safe',
      changedFiles: 1,
      addedLines: 10,
      deletedLines: 2,
      sensitiveFilesTouched: [],
      timestamp: 1700000000000,
    },
    snapshots: [
      {
        id: 'snap-1',
        ref: 'refs/vibeguard/snapshots/snap-1',
        createdAt: 1700000000000,
        message: 'Manual snapshot',
        filesCount: 1,
      },
    ],
    externalTools: {
      lefthook: false,
      gitleaks: false,
      gh: false,
      installCommands: {
        lefthook: 'brew install lefthook',
        gitleaks: 'brew install gitleaks',
        gh: 'brew install gh',
      },
    },
    setupActions: [],
    setupCards: [
      {
        id: 'git-hooks',
        title: 'Git Hooks',
        doneCount: 0,
        totalCount: 2,
        status: 'missing',
        globalActionId: 'initLefthook',
        globalActionLabel: 'Configure Lefthook',
        items: [
          {
            id: 'lefthook-cli',
            label: 'Lefthook CLI',
            status: 'missing',
            detail: 'Not installed',
            actionId: 'installLefthookCli',
            actionLabel: 'Install',
            installCommand: 'brew install lefthook',
          },
          {
            id: 'lefthook-cfg',
            label: 'lefthook.yml',
            status: 'missing',
            detail: 'Not configured',
            actionId: 'initLefthook',
            actionLabel: 'Configure',
          },
        ],
      },
    ],
    workspaceResolved: true,
    availableWorkspaces: ['/Users/dev/projects/demo-app'],
    ...overrides,
  };
}

describe('cockpitRenderer', () => {
  it('escapes untrusted HTML characters and formats compact paths', () => {
    expect(escapeHtml(`<script>"alert"&'1'</script>`)).toBe(
      '&lt;script&gt;&quot;alert&quot;&amp;&#39;1&#39;&lt;/script&gt;',
    );
    expect(formatCompactPath('/Users/alice/projects/app')).toBe('~/projects/app');
    expect(formatCompactPath('/home/alice/app')).toBe('~/app');
    expect(formatCompactPath('')).toBe('No active workspace');
    expect(buildFileUri('/Users/alice/my app', 'PRD.md')).toBe(
      'file:///Users/alice/my%20app/PRD.md',
    );
  });

  it('surfaces errorMessage when workspace is unresolved', () => {
    const snap = makeBaseSnapshot({
      workspaceResolved: false,
      workspaceRoot: '',
      projectName: 'No active workspace',
      errorMessage: 'Home directory root cannot be selected as a VibeGuard workspace.',
    });
    const html = renderCockpitHtml({
      snap,
      statusNotice: null,
      canMessage: true,
      isBusy: false,
      confirmRollback: false,
      pinnedWorkspace: null,
      showWorkspacePicker: false,
    });
    expect(html).toContain('notice-error');
    expect(html).toContain('Home directory root cannot be selected as a VibeGuard workspace.');
    expect(html).toContain('Select Workspace');
  });

  it('renders escaped project metadata, Setup Guard accordions, and 2-step rollback', () => {
    const snap = makeBaseSnapshot({
      projectName: 'demo<script>',
      docHealth: {
        ...makeBaseSnapshot().docHealth,
        prdProgress: {
          total: 4,
          done: 2,
          percent: 50,
          milestones: [],
          nextTask: 'Ship <Cockpit>',
        },
      },
    });
    const html = renderCockpitHtml({
      snap,
      statusNotice: { text: 'Snapshot saved', isError: false },
      canMessage: true,
      isBusy: false,
      confirmRollback: true,
      pinnedWorkspace: null,
      showWorkspacePicker: false,
    });

    expect(html).toContain('demo&lt;script&gt;');
    expect(html).toContain('Next: Ship &lt;Cockpit&gt;');
    expect(html).toContain('Confirm Rollback?');
    expect(html).toContain('btn-danger');
    expect(html).toContain('data-action="setupLefthook"');
    expect(html).toContain('data-setup-target="installLefthookCli"');
    expect(html).toContain('data-install-cmd="brew install lefthook"');
    expect(html).not.toContain('<script>');
  });

  it('omits message-only setup buttons when host lacks message capability and no installCommand', () => {
    const snap = makeBaseSnapshot({
      setupCards: [
        {
          id: 'github-security',
          title: 'GitHub Security',
          doneCount: 0,
          totalCount: 2,
          status: 'missing',
          items: [
            {
              id: 'gh-remote',
              label: 'GitHub Remote',
              status: 'missing',
              detail: 'No origin',
              actionId: 'initGithubRepo',
              actionLabel: 'Create Repo',
            },
            {
              id: 'gh-sec',
              label: 'Security',
              status: 'missing',
              detail: 'Pending',
              actionId: 'configureGithubSecurity',
              actionLabel: 'Apply',
            },
          ],
        },
      ],
    });
    const html = renderSetupHtml(snap, { isBusy: false, canMessage: false });
    expect(html).not.toContain('Create Repo');
    expect(html).toContain('data-action="githubSecurity"');
  });
});
