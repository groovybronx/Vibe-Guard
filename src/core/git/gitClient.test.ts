import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GITIGNORE_CONTENT,
  GitClient,
  parseNullDelimitedPaths,
  parsePorcelainStatusZ,
} from './gitClient';

describe('GitClient', () => {
  let tempDir: string;
  let git: GitClient;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'vibeguard-gitclient-'));
    git = new GitClient(tempDir);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('reports non-repository state before initRepository', async () => {
    expect(await git.isRepository()).toBe(false);
    expect(await git.hasCommits()).toBe(false);
    expect(await git.getCurrentBranch()).toBeNull();
    expect(await git.hasRemoteOrigin()).toBe(false);
    expect(await git.getRemoteOriginUrl()).toBeNull();
  });

  it('initializes repository on main, creates default .gitignore, and commits even without global git identity', async () => {
    vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
    vi.stubEnv('GIT_CONFIG_SYSTEM', '/dev/null');
    vi.stubEnv('GIT_AUTHOR_NAME', '');
    vi.stubEnv('GIT_AUTHOR_EMAIL', '');
    vi.stubEnv('GIT_COMMITTER_NAME', '');
    vi.stubEnv('GIT_COMMITTER_EMAIL', '');

    writeFileSync(path.join(tempDir, 'index.ts'), 'export const hello = 1;\n', 'utf8');

    const res = await git.initRepository();
    expect(res.success).toBe(true);
    expect(res.createdGitignore).toBe(true);
    expect(res.committed).toBe(true);
    expect(readFileSync(path.join(tempDir, '.gitignore'), 'utf8')).toBe(DEFAULT_GITIGNORE_CONTENT);
    expect(await git.isRepository()).toBe(true);
    expect(await git.hasCommits()).toBe(true);
    expect(await git.getCurrentBranch()).toBe('main');
  });

  it('preserves existing .gitignore during initRepository', async () => {
    const customGitignore = 'custom_dist/\n';
    writeFileSync(path.join(tempDir, '.gitignore'), customGitignore, 'utf8');

    const res = await git.initRepository();
    expect(res.success).toBe(true);
    expect(res.createdGitignore).toBe(false);
    expect(res.committed).toBe(true);
    expect(readFileSync(path.join(tempDir, '.gitignore'), 'utf8')).toBe(customGitignore);
  });

  it('tracks dirty files, untracked files, and numstat diff accurately', async () => {
    writeFileSync(path.join(tempDir, 'tracked.ts'), 'const a = 1;\n', 'utf8');
    await git.initRepository();

    writeFileSync(path.join(tempDir, 'tracked.ts'), 'const a = 1;\nconst b = 2;\n', 'utf8');
    writeFileSync(path.join(tempDir, 'untracked file.ts'), 'export const x = true;\n', 'utf8');

    const dirty = await git.getDirtyFiles();
    expect(dirty).toContain('tracked.ts');
    expect(dirty).toContain('untracked file.ts');

    const untracked = await git.getUntrackedFiles();
    expect(untracked).toEqual(['untracked file.ts']);

    const numstat = await git.getNumstatDiff();
    expect(numstat).toContain('1\t0\ttracked.ts');
  });

  it('detects configured origin remote URL', async () => {
    await git.initRepository();
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/example/repo.git'], {
      cwd: tempDir,
    });

    expect(await git.hasRemoteOrigin()).toBe(true);
    expect(await git.getRemoteOriginUrl()).toBe('https://github.com/example/repo.git');
  });

  it('parses NUL-delimited porcelain status and path lists including renames', () => {
    const statusOut = ' M src/app.ts\0R  new name.ts\0old name.ts\0?? extra.ts\0';
    expect(parsePorcelainStatusZ(statusOut)).toEqual(['src/app.ts', 'new name.ts', 'extra.ts']);
    expect(parsePorcelainStatusZ('')).toEqual([]);

    expect(parseNullDelimitedPaths('a.ts\0b c.ts\0')).toEqual(['a.ts', 'b c.ts']);
    expect(parseNullDelimitedPaths('')).toEqual([]);
  });
});
