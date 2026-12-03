import { describe, expect, it } from 'vitest';
import {
  buildManualPreflightItems,
  evaluateAutoPreflightChecks,
  isEnvIgnoredInGitignore,
  toggleManualPreflightState,
} from './preflight';

describe('isEnvIgnoredInGitignore', () => {
  it('returns true when .env or .env* is present in .gitignore', () => {
    expect(isEnvIgnoredInGitignore('node_modules/\n.env\ndist/\n')).toBe(true);
    expect(isEnvIgnoredInGitignore('# secrets\n.env*\n')).toBe(true);
    expect(isEnvIgnoredInGitignore('**/.env*\n')).toBe(true);
  });

  it('returns false when .env is commented out or absent', () => {
    expect(isEnvIgnoredInGitignore('node_modules/\ndist/\n')).toBe(false);
    expect(isEnvIgnoredInGitignore('# .env*\n')).toBe(false);
    expect(isEnvIgnoredInGitignore('!.env\n')).toBe(false);
  });
});

describe('evaluateAutoPreflightChecks', () => {
  it('passes all automatic checks when repo is initialized, .env is ignored, and 0 secrets exist', () => {
    const items = evaluateAutoPreflightChecks({
      isGitRepo: true,
      gitignoreContent: '.env*\nnode_modules/\n',
      criticalSecretsCount: 0,
    });
    expect(items).toHaveLength(3);
    expect(items.every((item) => item.passed)).toBe(true);
  });

  it('fails checks when gitignore is missing or critical secrets are detected', () => {
    const items = evaluateAutoPreflightChecks({
      isGitRepo: false,
      gitignoreContent: null,
      criticalSecretsCount: 2,
    });
    expect(items.every((item) => !item.passed)).toBe(true);
  });

  it('includes release-changelog-guard check when hasReleaseGuard is provided', () => {
    const passing = evaluateAutoPreflightChecks({
      isGitRepo: true,
      gitignoreContent: '.env*\n',
      criticalSecretsCount: 0,
      hasReleaseGuard: true,
    });
    expect(passing).toHaveLength(4);
    expect(passing[3]?.id).toBe('release-changelog-guard');
    expect(passing[3]?.passed).toBe(true);

    const failing = evaluateAutoPreflightChecks({
      isGitRepo: true,
      gitignoreContent: '.env*\n',
      criticalSecretsCount: 0,
      hasReleaseGuard: false,
    });
    expect(failing[3]?.passed).toBe(false);
  });

  it('includes lefthook and dependabot checks when provided', () => {
    const items = evaluateAutoPreflightChecks({
      isGitRepo: true,
      gitignoreContent: '.env*\n',
      criticalSecretsCount: 0,
      hasLefthookConfig: true,
      hasDependabotConfig: false,
    });
    expect(items.find((i) => i.id === 'lefthook-hooks')?.passed).toBe(true);
    expect(items.find((i) => i.id === 'dependabot-config')?.passed).toBe(false);
  });
});

describe('manual preflight state persistence helpers', () => {
  it('toggles manual item state immutably and builds resolved items', () => {
    const initial = {};
    const toggledOnce = toggleManualPreflightState(initial, 'env-separated');
    expect(toggledOnce['env-separated']).toBe(true);
    expect(initial).toEqual({});

    const items = buildManualPreflightItems(toggledOnce);
    expect(items.find((i) => i.id === 'env-separated')?.checked).toBe(true);
    expect(items.find((i) => i.id === 'api-spend-limits')?.checked).toBe(false);

    const toggledTwice = toggleManualPreflightState(toggledOnce, 'env-separated');
    expect(toggledTwice['env-separated']).toBe(false);
  });
});
