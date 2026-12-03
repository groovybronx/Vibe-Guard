import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getCockpitSnapshot, runCockpitAction } from './cockpitService';

describe('cockpitService', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'vg-cockpit-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('reports empty-folder phase and setup actions on a fresh directory', async () => {
    const snap = await getCockpitSnapshot(tempDir);
    expect(snap.phase).toBe('empty-folder');
    expect(snap.isGitRepo).toBe(false);
    expect(snap.setupActions.map((a) => a.id)).toEqual(['initGit', 'applyQuality']);
  });

  it('runs applyQuality, setupLefthook, createSnapshot, and rollbackLatest cleanly', async () => {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.email', 'test@vibeguard.dev'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.name', 'VibeGuard Test'], { cwd: tempDir });
    execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: tempDir });
    writeFileSync(path.join(tempDir, 'go.mod'), 'module example.com/demo\n', 'utf8');
    writeFileSync(path.join(tempDir, 'main.go'), 'package main\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: tempDir });
    execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'chore: init'], { cwd: tempDir });

    const qualityRes = await runCockpitAction(tempDir, 'applyQuality');
    expect(qualityRes.ok).toBe(true);
    expect(qualityRes.snapshot.stacks).toContain('Go');
    expect(qualityRes.snapshot.docHealth.hasEditorConfig).toBe(true);

    const hooksRes = await runCockpitAction(tempDir, 'setupLefthook');
    expect(hooksRes.ok).toBe(true);
    expect(hooksRes.snapshot.docHealth.hasLefthook).toBe(true);

    // Modify tracked file, snapshot, modify again, then rollback
    writeFileSync(path.join(tempDir, 'main.go'), 'package main\n// safe v2\n', 'utf8');
    const snapRes = await runCockpitAction(tempDir, 'createSnapshot');
    expect(snapRes.ok).toBe(true);
    expect(snapRes.snapshot.snapshots.length).toBeGreaterThanOrEqual(1);

    writeFileSync(path.join(tempDir, 'main.go'), 'package main\n// broken\n', 'utf8');
    const rbRes = await runCockpitAction(tempDir, 'rollbackLatest');
    expect(rbRes.ok).toBe(true);
    expect(readFileSync(path.join(tempDir, 'main.go'), 'utf8')).toContain('// safe v2');
  });
});
