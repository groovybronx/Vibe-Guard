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

  it('surfaces real Radar critical secrets, pending AGENTS rules, and active Git branch in setupRelease', async () => {
    execFileSync('git', ['init', '-b', 'trunk'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.email', 'test@vibeguard.dev'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.name', 'VibeGuard Test'], { cwd: tempDir });
    execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: tempDir });
    writeFileSync(
      path.join(tempDir, 'leak-a.ts'),
      'export const a = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;\n',
      'utf8',
    );
    writeFileSync(
      path.join(tempDir, 'leak-b.ts'),
      'export const b = process.env.NEXT_PUBLIC_OPENAI_API_KEY;\n',
      'utf8',
    );
    execFileSync('git', ['add', '-A'], { cwd: tempDir });
    execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'chore: init'], { cwd: tempDir });

    const snap = await getCockpitSnapshot(tempDir);
    const gitCard = snap.setupCards.find((card) => card.id === 'git-secrets');
    const radarItem = gitCard?.items.find((item) => item.id === 'radar-secrets');
    expect(radarItem?.status).toBe('warning');
    expect(radarItem?.detail).toContain('2');

    const agentsCard = snap.setupCards.find((card) => card.id === 'agents-md');
    const rulesItem = agentsCard?.items.find((item) => item.id === 'agents-rules');
    expect(rulesItem?.status).toBe('missing');
    expect(rulesItem?.detail).toContain('1');

    const releaseRes = await runCockpitAction(tempDir, 'setupRelease');
    expect(releaseRes.ok).toBe(true);
    const workflow = readFileSync(
      path.join(tempDir, '.github', 'workflows', 'release-please.yml'),
      'utf8',
    );
    expect(workflow).toContain('- trunk');
  });

  it('supports setupDebug, syncAgents, githubSecurity (no remote), and scanRadar actions', async () => {
    writeFileSync(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ name: 'parity-app', version: '1.0.0' }),
      'utf8',
    );
    writeFileSync(
      path.join(tempDir, 'leak.ts'),
      'export const key = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;\n',
      'utf8',
    );

    const debugRes = await runCockpitAction(tempDir, 'setupDebug');
    expect(debugRes.ok).toBe(true);
    expect(readFileSync(path.join(tempDir, '.vscode', 'launch.json'), 'utf8')).toContain(
      'configurations',
    );

    const syncRes = await runCockpitAction(tempDir, 'syncAgents');
    expect(syncRes.ok).toBe(true);
    expect(syncRes.message).toContain('AGENTS.md');

    const secNoGitRes = await runCockpitAction(tempDir, 'githubSecurity');
    expect(secNoGitRes.ok).toBe(false);

    const radarRes = await runCockpitAction(tempDir, 'scanRadar');
    expect(radarRes.ok).toBe(true);
    expect(radarRes.message).toContain('Radar scan complete');
    expect(radarRes.warnings?.length).toBeGreaterThan(0);
  });
});
