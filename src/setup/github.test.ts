import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import {
  evaluatePublicPushSafety,
  isValidRepoSlug,
  normalizeRepoSlug,
  selectGithubCreationStrategy,
} from './githubGuard';
import {
  buildGithubCiWorkflow,
  detectAvailableCiScripts,
  detectPackageManager,
  writeGithubCiWorkflow,
} from './githubWorkflow';

describe('githubGuard', () => {
  afterEach(() => {
    setLocale('en');
  });

  it('blocks public push when .env is not ignored or critical secrets exist', () => {
    setLocale('en');
    const blockedEnv = evaluatePublicPushSafety({ envIgnored: false, criticalSecretsCount: 0 });
    expect(blockedEnv.allowed).toBe(false);
    expect(blockedEnv.reasons).toHaveLength(1);

    const blockedBoth = evaluatePublicPushSafety({ envIgnored: false, criticalSecretsCount: 2 });
    expect(blockedBoth.allowed).toBe(false);
    expect(blockedBoth.reasons).toHaveLength(2);
  });

  it('allows public push when .env is ignored and 0 critical secrets exist', () => {
    const safe = evaluatePublicPushSafety({ envIgnored: true, criticalSecretsCount: 0 });
    expect(safe.allowed).toBe(true);
    expect(safe.reasons).toEqual([]);
  });

  it('normalizes and validates repository slugs', () => {
    expect(normalizeRepoSlug('  My Vibe App! ')).toBe('My-Vibe-App');
    expect(normalizeRepoSlug('...')).toBe('my-project');
    expect(isValidRepoSlug('Vibe-Guard')).toBe(true);
    expect(isValidRepoSlug('.hidden')).toBe(false);
    expect(isValidRepoSlug('bad name')).toBe(false);
  });

  it('selects gh-cli first, then ide-api, then none', () => {
    expect(selectGithubCreationStrategy(true, true)).toBe('gh-cli');
    expect(selectGithubCreationStrategy(false, true)).toBe('ide-api');
    expect(selectGithubCreationStrategy(false, false)).toBe('none');
  });
});

describe('githubWorkflow', () => {
  it('detects only scripts actually present in package.json', () => {
    const pkg = JSON.stringify({
      scripts: {
        dev: 'vite',
        lint: 'eslint src',
        build: 'vite build',
      },
    });
    expect(detectAvailableCiScripts(pkg)).toEqual(['lint', 'build']);
    expect(detectAvailableCiScripts(null)).toEqual([]);
  });

  it('detects package manager from lockfiles and generates adapted YAML', () => {
    expect(detectPackageManager({ hasPnpmLock: true })).toBe('pnpm');
    expect(detectPackageManager({ hasYarnLock: true })).toBe('yarn');
    expect(detectPackageManager({})).toBe('npm');

    const pnpmYaml = buildGithubCiWorkflow(['typecheck', 'test'], 'pnpm');
    expect(pnpmYaml).toContain('pnpm/action-setup@v4');
    expect(pnpmYaml).toContain('run: pnpm install --frozen-lockfile');
    expect(pnpmYaml).toContain('run: pnpm run typecheck');
    expect(pnpmYaml).toContain('run: pnpm run test');
    expect(pnpmYaml).not.toContain('lint');
  });

  it('refuses to overwrite existing ci.yml unless overwrite is true', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-ci-test-'));
    try {
      await writeFile(
        path.join(tmpDir, 'package.json'),
        JSON.stringify({ scripts: { test: 'vitest run', build: 'tsc' } }),
        'utf8',
      );
      await mkdir(path.join(tmpDir, '.github', 'workflows'), { recursive: true });
      const ciPath = path.join(tmpDir, '.github', 'workflows', 'ci.yml');
      await writeFile(ciPath, 'name: Custom\n', 'utf8');

      const blocked = await writeGithubCiWorkflow(tmpDir, false);
      expect(blocked.written).toBe(false);
      expect(blocked.alreadyExists).toBe(true);
      expect(await readFile(ciPath, 'utf8')).toBe('name: Custom\n');

      const overwritten = await writeGithubCiWorkflow(tmpDir, true);
      expect(overwritten.written).toBe(true);
      expect(await readFile(ciPath, 'utf8')).toContain('run: npm run test');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
