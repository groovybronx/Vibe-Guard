import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitClient } from './gitClient';
import { SnapshotManager } from './snapshotManager';

describe('SnapshotManager', () => {
  let tempDir: string;
  let git: GitClient;
  let manager: SnapshotManager;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'vibeguard-snap-'));
    execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.email', 'test@vibeguard.dev'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.name', 'VibeGuard Test'], { cwd: tempDir });
    execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: tempDir });
    writeFileSync(path.join(tempDir, 'app.ts'), 'export const version = 1;\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: tempDir });
    execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'chore: init'], { cwd: tempDir });

    git = new GitClient(tempDir);
    manager = new SnapshotManager(git);
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('returns null when working tree is clean', async () => {
    const snap = await manager.createSnapshot('manual');
    expect(snap).toBeNull();
  });

  it('creates an isolated snapshot without advancing HEAD', async () => {
    const headBefore = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: tempDir,
      encoding: 'utf8',
    });
    writeFileSync(path.join(tempDir, 'app.ts'), 'export const version = 2;\n', 'utf8');

    const snap = await manager.createSnapshot('manual');
    expect(snap).not.toBeNull();
    expect(snap?.ref.startsWith('refs/vibeguard/snapshots/')).toBe(true);

    const headAfter = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: tempDir,
      encoding: 'utf8',
    });
    expect(headAfter).toBe(headBefore);

    const list = await manager.listSnapshots();
    expect(list).toHaveLength(1);
    expect(list[0]?.ref).toBe(snap?.ref);
  });

  it('rolls back tracked files and creates a pre-rollback backup snapshot', async () => {
    writeFileSync(path.join(tempDir, 'app.ts'), 'export const version = 2;\n', 'utf8');
    const safeSnap = await manager.createSnapshot('manual');
    expect(safeSnap).not.toBeNull();

    writeFileSync(path.join(tempDir, 'app.ts'), 'export const version = 999;\n', 'utf8');

    const result = await manager.rollbackToSnapshot(safeSnap!.ref);
    expect(result.restored).toBe(true);
    expect(result.backupSnapshot).not.toBeNull();
    expect(result.backupSnapshot?.message).toContain('vibeguard:pre-rollback-backup:');

    const restoredContent = readFileSync(path.join(tempDir, 'app.ts'), 'utf8');
    expect(restoredContent).toBe('export const version = 2;\n');

    const staged = execFileSync('git', ['diff', '--cached', '--name-only'], {
      cwd: tempDir,
      encoding: 'utf8',
    }).trim();
    expect(staged).toBe('');
  });

  it('prunes only oldest auto snapshots while keeping manual and backup snapshots', async () => {
    writeFileSync(path.join(tempDir, 'app.ts'), 'export const version = 2;\n', 'utf8');
    const manual = await manager.createSnapshot('manual');
    expect(manual).not.toBeNull();

    writeFileSync(path.join(tempDir, 'app.ts'), 'export const version = 3;\n', 'utf8');
    const auto1 = await manager.createSnapshot('auto');
    await new Promise((r) => setTimeout(r, 15));

    writeFileSync(path.join(tempDir, 'app.ts'), 'export const version = 4;\n', 'utf8');
    const auto2 = await manager.createSnapshot('auto');
    await new Promise((r) => setTimeout(r, 15));

    writeFileSync(path.join(tempDir, 'app.ts'), 'export const version = 5;\n', 'utf8');
    const auto3 = await manager.createSnapshot('auto');

    expect(auto1 && auto2 && auto3).toBeTruthy();

    const pruned = await manager.pruneAutoSnapshots(1);
    expect(pruned).toBe(2);

    const remaining = await manager.listSnapshots();
    const refs = remaining.map((s) => s.ref);
    expect(refs).toContain(manual!.ref);
    expect(refs).toContain(auto3!.ref);
    expect(refs).not.toContain(auto1!.ref);
    expect(refs).not.toContain(auto2!.ref);
  });

  it('returns localized error when workspace is not a git repository', async () => {
    const nonGitDir = mkdtempSync(path.join(os.tmpdir(), 'vibeguard-nongit-'));
    try {
      const nonGitManager = new SnapshotManager(new GitClient(nonGitDir));
      const res = await nonGitManager.rollbackToSnapshot('refs/vibeguard/snapshots/missing');
      expect(res.restored).toBe(false);
      expect(res.errorMessage).toBe('The current workspace does not contain a Git repository.');
    } finally {
      rmSync(nonGitDir, { recursive: true, force: true });
    }
  });

  it('captures untracked files without modifying the git index and restores them on rollback', async () => {
    writeFileSync(path.join(tempDir, 'new-feature.ts'), 'export const feature = "v1";\n', 'utf8');

    const snap = await manager.createSnapshot('manual');
    expect(snap).not.toBeNull();
    expect(snap?.filesCount).toBe(1);

    // Ensure `.git/index` was not polluted (new-feature.ts must still be untracked)
    const untracked = await git.getUntrackedFiles();
    expect(untracked).toContain('new-feature.ts');

    // Overwrite untracked file and rollback
    writeFileSync(
      path.join(tempDir, 'new-feature.ts'),
      'export const feature = "broken";\n',
      'utf8',
    );
    const rollbackRes = await manager.rollbackToSnapshot(snap!.ref);
    expect(rollbackRes.restored).toBe(true);
    expect(rollbackRes.backupSnapshot).not.toBeNull();
    expect(rollbackRes.backupSnapshot?.message.startsWith('vibeguard:pre-rollback-backup:')).toBe(
      true,
    );

    const restored = readFileSync(path.join(tempDir, 'new-feature.ts'), 'utf8');
    expect(restored).toBe('export const feature = "v1";\n');

    const staged = execFileSync('git', ['diff', '--cached', '--name-only'], {
      cwd: tempDir,
      encoding: 'utf8',
    }).trim();
    expect(staged).toBe('');
  });

  it('keeps .git/index clean and preserves post-snapshot untracked files on rollback', async () => {
    writeFileSync(path.join(tempDir, 'app.ts'), 'export const version = 2;\n', 'utf8');
    const snap = await manager.createSnapshot('manual');
    expect(snap).not.toBeNull();

    writeFileSync(path.join(tempDir, 'app.ts'), 'export const version = 3;\n', 'utf8');
    writeFileSync(path.join(tempDir, 'post-snap-note.txt'), 'keep me\n', 'utf8');

    const rb = await manager.rollbackToSnapshot(snap!.ref);
    expect(rb.restored).toBe(true);
    expect(readFileSync(path.join(tempDir, 'app.ts'), 'utf8')).toBe('export const version = 2;\n');
    expect(readFileSync(path.join(tempDir, 'post-snap-note.txt'), 'utf8')).toBe('keep me\n');

    const staged = execFileSync('git', ['diff', '--cached', '--name-only'], {
      cwd: tempDir,
      encoding: 'utf8',
    }).trim();
    expect(staged).toBe('');
  });

  it('serializes concurrent auto and pre-rollback-backup snapshots without overwriting labels', async () => {
    writeFileSync(path.join(tempDir, 'app.ts'), 'export const version = 10;\n', 'utf8');

    const [autoSnap, backupSnap] = await Promise.all([
      manager.createSnapshot('auto'),
      manager.createSnapshot('pre-rollback-backup'),
    ]);

    expect(autoSnap).not.toBeNull();
    expect(backupSnap).not.toBeNull();
    expect(autoSnap?.ref).not.toBe(backupSnap?.ref);
    expect(autoSnap?.message.startsWith('vibeguard:auto:')).toBe(true);
    expect(backupSnap?.message.startsWith('vibeguard:pre-rollback-backup:')).toBe(true);

    // Pruning all auto snapshots must keep the concurrent backup snapshot
    const pruned = await manager.pruneAutoSnapshots(0);
    expect(pruned).toBe(1);

    const remaining = await manager.listSnapshots();
    expect(remaining.map((s) => s.ref)).toContain(backupSnap!.ref);
    expect(remaining.map((s) => s.ref)).not.toContain(autoSnap!.ref);
  });

  it('handles filenames with spaces and non-ASCII characters across dirty, snapshot, and impacted files', async () => {
    const specialName = 'dossier café/mon fichier été.ts';
    const fullPath = path.join(tempDir, specialName);
    execFileSync('mkdir', ['-p', path.dirname(fullPath)]);
    writeFileSync(fullPath, 'export const label = "v1";\n', 'utf8');

    const dirty = await git.getDirtyFiles();
    expect(dirty).toContain(specialName);

    const snap = await manager.createSnapshot('manual');
    expect(snap).not.toBeNull();

    writeFileSync(fullPath, 'export const label = "v2";\n', 'utf8');
    const impacted = await manager.getImpactedFiles(snap!.ref);
    expect(impacted).toContain(specialName);
  });

  it('rejects invalid or non-snapshot refs in rollbackToSnapshot and getImpactedFiles', async () => {
    expect(await manager.getImpactedFiles('HEAD')).toEqual([]);
    expect(await manager.getImpactedFiles('--all')).toEqual([]);
    expect(await manager.getImpactedFiles('refs/vibeguard/snapshots/a..b')).toEqual([]);

    const res = await manager.rollbackToSnapshot('refs/heads/main');
    expect(res.restored).toBe(false);
    expect(res.backupSnapshot).toBeNull();
  });

  it('rejects option-like remote URLs and branch names in GitClient.addRemoteAndPush', async () => {
    const badUrl = await git.addRemoteAndPush('--upload-pack=evil', 'main');
    expect(badUrl.ok).toBe(false);

    const badBranch = await git.addRemoteAndPush('https://github.com/org/repo.git', '--force');
    expect(badBranch.ok).toBe(false);
  });

  it('preserves staged sibling changes in a monorepo during subdirectory rollback', async () => {
    const webDir = path.join(tempDir, 'packages', 'web');
    const apiDir = path.join(tempDir, 'packages', 'api');
    mkdirSync(webDir, { recursive: true });
    mkdirSync(apiDir, { recursive: true });
    writeFileSync(path.join(webDir, 'app.ts'), 'export const web = 1;\n', 'utf8');
    writeFileSync(path.join(apiDir, 'server.ts'), 'export const api = 1;\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: tempDir });
    execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'feat: add packages'], { cwd: tempDir });

    const webManager = new SnapshotManager(new GitClient(webDir));
    writeFileSync(path.join(webDir, 'app.ts'), 'export const web = 2;\n', 'utf8');
    const snap = await webManager.createSnapshot('manual');
    expect(snap).not.toBeNull();

    writeFileSync(path.join(webDir, 'app.ts'), 'export const web = 99;\n', 'utf8');

    // Stage an index-only change and a new file in the sibling `packages/api` directory
    writeFileSync(path.join(apiDir, 'server.ts'), 'export const api = 2;\n', 'utf8');
    execFileSync('git', ['add', 'packages/api/server.ts'], { cwd: tempDir });
    writeFileSync(path.join(apiDir, 'server.ts'), 'export const api = 1;\n', 'utf8');
    writeFileSync(path.join(apiDir, 'staged-only.ts'), 'export const stagedOnly = true;\n', 'utf8');
    execFileSync('git', ['add', 'packages/api/staged-only.ts'], { cwd: tempDir });

    const rb = await webManager.rollbackToSnapshot(snap!.ref);
    expect(rb.restored).toBe(true);
    expect(readFileSync(path.join(webDir, 'app.ts'), 'utf8')).toBe('export const web = 2;\n');

    const stagedFiles = execFileSync('git', ['diff', '--cached', '--name-only'], {
      cwd: tempDir,
      encoding: 'utf8',
    })
      .trim()
      .split(/\r?\n/);
    expect(stagedFiles).toContain('packages/api/server.ts');
    expect(stagedFiles).toContain('packages/api/staged-only.ts');
    expect(stagedFiles).not.toContain('packages/web/app.ts');
  });

  it('does not create a pre-rollback-backup when target snapshot ref does not exist', async () => {
    writeFileSync(path.join(tempDir, 'app.ts'), 'export const x = 2;\n', 'utf8');

    const res = await manager.rollbackToSnapshot('refs/vibeguard/snapshots/999999-missing');
    expect(res.restored).toBe(false);
    expect(res.backupSnapshot).toBeNull();
    expect(await manager.listSnapshots()).toEqual([]);
  });
});
