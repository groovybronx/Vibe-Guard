import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { GitClient } from './gitClient';
import { SnapshotManager } from './snapshotManager';

describe('SnapshotManager', () => {
  let tempDir: string;
  let git: GitClient;
  let manager: SnapshotManager;

  beforeEach(() => {
    setLocale('en');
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

  it('serializes concurrent createSnapshot calls without overwriting distinct labels', async () => {
    writeFileSync(path.join(tempDir, 'app.ts'), 'export const version = 2;\n', 'utf8');

    const [autoSnap, backupSnap] = await Promise.all([
      manager.createSnapshot('auto'),
      manager.createSnapshot('pre-rollback-backup'),
    ]);

    expect(autoSnap).not.toBeNull();
    expect(backupSnap).not.toBeNull();
    expect(autoSnap?.message.startsWith('vibeguard:auto:')).toBe(true);
    expect(backupSnap?.message.startsWith('vibeguard:pre-rollback-backup:')).toBe(true);
    expect(autoSnap?.ref).not.toBe(backupSnap?.ref);
  });

  it('captures untracked-only changes in snapshots and pre-rollback backups', async () => {
    writeFileSync(path.join(tempDir, 'untracked.ts'), 'export const fresh = true;\n', 'utf8');

    const snap = await manager.createSnapshot('manual');
    expect(snap).not.toBeNull();
    expect(snap?.filesCount).toBe(1);

    writeFileSync(path.join(tempDir, 'untracked.ts'), 'export const fresh = false;\n', 'utf8');
    const rollback = await manager.rollbackToSnapshot(snap!.ref);
    expect(rollback.restored).toBe(true);
    expect(rollback.backupSnapshot).not.toBeNull();
    expect(readFileSync(path.join(tempDir, 'untracked.ts'), 'utf8')).toBe(
      'export const fresh = true;\n',
    );
  });

  it('handles filenames with spaces and non-ASCII characters via -z git output', async () => {
    const specialName = 'mon fichier éàü.ts';
    writeFileSync(path.join(tempDir, specialName), 'export const ok = true;\n', 'utf8');

    const dirty = await git.getDirtyFiles();
    const untracked = await git.getUntrackedFiles();
    expect(dirty).toContain(specialName);
    expect(untracked).toContain(specialName);

    const snap = await manager.createSnapshot('manual');
    expect(snap).not.toBeNull();
    const impacted = await manager.getImpactedFiles(snap!.ref);
    expect(impacted).toContain(specialName);
  });

  it('rejects snapshot refs outside refs/vibeguard/snapshots/', async () => {
    await expect(manager.getImpactedFiles('HEAD')).rejects.toThrow('Invalid snapshot ref');
    await expect(manager.rollbackToSnapshot('main')).rejects.toThrow('Invalid snapshot ref');
  });
});
