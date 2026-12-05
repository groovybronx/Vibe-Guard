import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildSetupGuardCards,
  inspectSetupGuardFiles,
  isEnvIgnoredInGitignore,
  type SetupGuardEvaluationInput,
} from './setupGuard';

function createAllOkInput(
  overrides: Partial<SetupGuardEvaluationInput> = {},
): SetupGuardEvaluationInput {
  return {
    locale: 'en',
    isGitRepo: true,
    isEnvIgnored: true,
    criticalSecretsCount: 0,
    hasEditorConfig: true,
    hasGitignore: true,
    hasVscodeSettings: true,
    hasVscodeExtensions: true,
    hasLefthookConfig: true,
    hasLefthookBinary: true,
    hasGitleaksBinary: true,
    lefthookInstallCommand: 'brew install lefthook',
    gitleaksInstallCommand: 'brew install gitleaks',
    hasLaunchConfig: true,
    hasGithubWorkflow: true,
    hasDetectableCiScripts: true,
    hasReleaseGuard: true,
    hasRemoteOrigin: true,
    hasDependabotConfig: true,
    hasGhBinary: true,
    ghInstallCommand: 'brew install gh',
    hasAgentsMd: true,
    pendingAgentsRuleCount: 0,
    ...overrides,
  };
}

describe('setupGuard', () => {
  it('detects .env ignore patterns in .gitignore including negations', () => {
    expect(isEnvIgnoredInGitignore('node_modules/\n.env*\n')).toBe(true);
    expect(isEnvIgnoredInGitignore('# .env\n!.env\n')).toBe(false);
    expect(isEnvIgnoredInGitignore('.env*\n!.env\n')).toBe(false);
    expect(isEnvIgnoredInGitignore('.env*\n!.env\n.env\n')).toBe(true);
    expect(isEnvIgnoredInGitignore('dist/\n')).toBe(false);
  });

  it('builds 6 all-ok accordion cards when everything is configured', () => {
    const cards = buildSetupGuardCards(createAllOkInput());
    expect(cards).toHaveLength(6);
    for (const card of cards) {
      expect(card.status).toBe('ok');
      expect(card.doneCount).toBe(card.totalCount);
      expect(card.globalActionId).toBeUndefined();
    }
  });

  it('surfaces granular missing items and targeted install actions', () => {
    const cards = buildSetupGuardCards(
      createAllOkInput({
        locale: 'fr',
        hasEditorConfig: false,
        hasVscodeSettings: true,
        hasLefthookBinary: false,
        criticalSecretsCount: 2,
      }),
    );

    const gitCard = cards.find((c) => c.id === 'git-secrets');
    expect(gitCard?.status).toBe('warning');
    const radarItem = gitCard?.items.find((i) => i.id === 'radar-secrets');
    expect(radarItem?.status).toBe('warning');
    expect(radarItem?.actionId).toBe('scanRadar');

    const qualityCard = cards.find((c) => c.id === 'quality-stack');
    expect(qualityCard?.doneCount).toBe(3);
    expect(qualityCard?.totalCount).toBe(4);
    expect(qualityCard?.globalActionId).toBe('initWorkspaceQuality');
    expect(qualityCard?.items.find((i) => i.id === 'editorconfig')?.actionId).toBe(
      'initWorkspaceQuality',
    );
    expect(qualityCard?.items.find((i) => i.id === 'vscode-settings')?.actionId).toBeUndefined();

    const hooksCard = cards.find((c) => c.id === 'git-hooks');
    const cliItem = hooksCard?.items.find((i) => i.id === 'lefthook-cli');
    expect(cliItem?.actionId).toBe('installLefthookCli');
    expect(cliItem?.installCommand).toBe('brew install lefthook');
  });

  it('inspects granular workspace setup files', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-setup-guard-'));
    try {
      await writeFile(path.join(tmpDir, '.editorconfig'), 'root = true\n', 'utf8');
      await writeFile(path.join(tmpDir, '.gitignore'), '.env*\n', 'utf8');
      await mkdir(path.join(tmpDir, '.vscode'), { recursive: true });
      await writeFile(path.join(tmpDir, '.vscode', 'settings.json'), '{}\n', 'utf8');

      const inspected = await inspectSetupGuardFiles(tmpDir);
      expect(inspected.hasEditorConfig).toBe(true);
      expect(inspected.hasGitignore).toBe(true);
      expect(inspected.isEnvIgnored).toBe(true);
      expect(inspected.hasVscodeSettings).toBe(true);
      expect(inspected.hasVscodeExtensions).toBe(false);
      expect(inspected.hasLaunchConfig).toBe(false);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
