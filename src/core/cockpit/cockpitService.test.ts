import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as radarAnalyzer from '../radar/analyzer';
import {
  getCockpitSnapshot,
  invalidateWorkspaceRadarCache,
  runCockpitAction,
} from './cockpitService';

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

  it('syncAgents preserves existing learned rules and clears pending-rules card', async () => {
    writeFileSync(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ name: 'sync-app', version: '1.0.0' }),
      'utf8',
    );
    writeFileSync(
      path.join(tempDir, 'leak1.ts'),
      'export const k1 = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;\n',
      'utf8',
    );
    writeFileSync(
      path.join(tempDir, 'leak2.ts'),
      'export const k2 = process.env.NEXT_PUBLIC_OPENAI_API_KEY;\n',
      'utf8',
    );
    writeFileSync(
      path.join(tempDir, 'AGENTS.md'),
      [
        '# AGENTS.md — sync-app',
        '',
        '<!-- VIBEGUARD:START -->',
        '## VibeGuard — Learned Project Rules',
        '',
        '_Last updated: 2026-12-01_',
        '',
        '- Custom learned rule _(x3)_',
        '<!-- VIBEGUARD:END -->',
        '',
      ].join('\n'),
      'utf8',
    );

    const beforeSnap = await getCockpitSnapshot(tempDir);
    const beforeRulesItem = beforeSnap.setupCards
      .find((c) => c.id === 'agents-md')
      ?.items.find((i) => i.id === 'agents-rules');
    expect(beforeRulesItem?.status).toBe('missing');

    const syncRes = await runCockpitAction(tempDir, 'syncAgents');
    expect(syncRes.ok).toBe(true);

    const updatedAgents = readFileSync(path.join(tempDir, 'AGENTS.md'), 'utf8');
    expect(updatedAgents).toContain('- Custom learned rule _(x3)_');
    expect(updatedAgents).toContain('NEXT_PUBLIC_*');

    const afterRulesItem = syncRes.snapshot.setupCards
      .find((c) => c.id === 'agents-md')
      ?.items.find((i) => i.id === 'agents-rules');
    expect(afterRulesItem?.status).toBe('ok');
  });

  it('githubSecurity returns ok: false when local dependabot is written but gh fails', async () => {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir });
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/example/app.git'], {
      cwd: tempDir,
    });
    writeFileSync(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ name: 'gh-fail-app', version: '1.0.0' }),
      'utf8',
    );

    const binDir = mkdtempSync(path.join(os.tmpdir(), 'vg-fake-bin-'));
    const fakeGh = path.join(binDir, 'gh');
    writeFileSync(fakeGh, '#!/bin/sh\nexit 1\n', 'utf8');
    chmodSync(fakeGh, 0o755);

    const prevPath = process.env.PATH ?? '';
    process.env.PATH = `${binDir}${path.delimiter}${prevPath}`;
    try {
      const res = await runCockpitAction(tempDir, 'githubSecurity');
      expect(res.ok).toBe(false);
      expect(res.message).toContain('dependabot.yml');
      expect(res.message).toContain('failed');
      expect(res.warnings?.length).toBeGreaterThan(0);
    } finally {
      process.env.PATH = prevPath;
      rmSync(binDir, { recursive: true, force: true });
    }
  });

  it('scanRadar marks results as partial when exceeding 200 files and isolates unreadable files', async () => {
    for (let i = 0; i < 205; i += 1) {
      writeFileSync(
        path.join(tempDir, `file_${String(i).padStart(3, '0')}.ts`),
        i === 0
          ? 'export const k = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;\n'
          : `export const n${i} = ${i};\n`,
        'utf8',
      );
    }

    const partialRes = await runCockpitAction(tempDir, 'scanRadar');
    expect(partialRes.ok).toBe(true);
    expect(partialRes.message).toContain('Radar scan partial');
    expect(partialRes.message).toContain('5 omitted');
    expect(partialRes.warnings?.some((w) => w.includes('omitted'))).toBe(true);

    // Also test unreadable file isolation on a small set
    const isolatedDir = mkdtempSync(path.join(os.tmpdir(), 'vg-radar-perm-'));
    const unreadablePath = path.join(isolatedDir, 'unreadable.ts');
    try {
      writeFileSync(
        path.join(isolatedDir, 'good.ts'),
        'export const k = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;\n',
        'utf8',
      );
      writeFileSync(unreadablePath, 'export const secret = 1;\n', 'utf8');
      chmodSync(unreadablePath, 0o000);

      const isolatedRes = await runCockpitAction(isolatedDir, 'scanRadar');
      expect(isolatedRes.ok).toBe(true);
      expect(isolatedRes.message).toContain('Radar scan partial');
      expect(isolatedRes.message).toContain('1 failed');
      expect(isolatedRes.message).toContain('1 finding(s)');
      expect(isolatedRes.warnings?.some((w) => w.includes('unreadable.ts: scan failed'))).toBe(
        true,
      );
    } finally {
      chmodSync(unreadablePath, 0o644);
      rmSync(isolatedDir, { recursive: true, force: true });
    }
  });

  it('caches Radar scans for 30s and avoids duplicate scans in scanRadar', async () => {
    invalidateWorkspaceRadarCache();
    writeFileSync(
      path.join(tempDir, 'leak.ts'),
      'export const k = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;\n',
      'utf8',
    );
    const spy = vi.spyOn(radarAnalyzer, 'collectWorkspaceRadarFiles');
    try {
      await getCockpitSnapshot(tempDir);
      await getCockpitSnapshot(tempDir);
      expect(spy).toHaveBeenCalledTimes(1);

      invalidateWorkspaceRadarCache(tempDir);
      const res = await runCockpitAction(tempDir, 'scanRadar');
      expect(res.ok).toBe(true);
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
      invalidateWorkspaceRadarCache();
    }
  });

  it('skips symlinks pointing outside the workspace during scanRadar', async () => {
    invalidateWorkspaceRadarCache();
    const outsideDir = mkdtempSync(path.join(os.tmpdir(), 'vg-radar-ext-'));
    try {
      const extSecret = path.join(outsideDir, 'ext-leak.ts');
      writeFileSync(
        extSecret,
        'export const k = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;\n',
        'utf8',
      );
      symlinkSync(extSecret, path.join(tempDir, 'linked-leak.ts'));

      const res = await runCockpitAction(tempDir, 'scanRadar');
      expect(res.ok).toBe(true);
      expect(res.message).toContain('0 finding(s)');
    } finally {
      rmSync(outsideDir, { recursive: true, force: true });
      invalidateWorkspaceRadarCache();
    }
  });

  it('does not repopulate cache from an in-flight scan invalidated mid-execution', async () => {
    invalidateWorkspaceRadarCache();
    writeFileSync(path.join(tempDir, 'clean.ts'), 'export const ok = 1;\n', 'utf8');

    const origCollect = radarAnalyzer.collectWorkspaceRadarFiles;
    let callCount = 0;
    const spy = vi
      .spyOn(radarAnalyzer, 'collectWorkspaceRadarFiles')
      .mockImplementation(async (root) => {
        callCount += 1;
        if (callCount === 1) {
          await new Promise((resolve) => setTimeout(resolve, 40));
        }
        return origCollect(root);
      });

    try {
      const inFlight = getCockpitSnapshot(tempDir);
      await new Promise((resolve) => setTimeout(resolve, 10));
      invalidateWorkspaceRadarCache(tempDir);
      await inFlight;

      await getCockpitSnapshot(tempDir);
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
      invalidateWorkspaceRadarCache();
    }
  });

  it('supports setupCi and setupRelease without overwriting existing release manifest or using feature branches', async () => {
    execFileSync('git', ['init', '-b', 'feat/demo'], { cwd: tempDir });
    writeFileSync(path.join(tempDir, 'requirements.txt'), 'pytest\n', 'utf8');

    const ciRes = await runCockpitAction(tempDir, 'setupCi');
    expect(ciRes.ok).toBe(true);
    const ciYaml = readFileSync(path.join(tempDir, '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(ciYaml).toContain('actions/setup-python@v5');

    // Pre-existing manifest with released version should be preserved
    writeFileSync(
      path.join(tempDir, '.release-please-manifest.json'),
      '{\n  ".": "2.4.0"\n}\n',
      'utf8',
    );

    const releaseRes = await runCockpitAction(tempDir, 'setupRelease');
    expect(releaseRes.ok).toBe(true);
    const releaseYaml = readFileSync(
      path.join(tempDir, '.github', 'workflows', 'release-please.yml'),
      'utf8',
    );
    expect(releaseYaml).toContain('- main');
    expect(releaseYaml).not.toContain('feat/demo');

    const config = JSON.parse(
      readFileSync(path.join(tempDir, 'release-please-config.json'), 'utf8'),
    ) as { packages: Record<string, { 'release-type': string }> };
    expect(config.packages['.']?.['release-type']).toBe('python');

    const manifest = JSON.parse(
      readFileSync(path.join(tempDir, '.release-please-manifest.json'), 'utf8'),
    ) as Record<string, string>;
    expect(manifest['.']).toBe('2.4.0');
  });

  it('handles initGit and non-git / empty-snapshot guardrails cleanly', async () => {
    const snapFail = await runCockpitAction(tempDir, 'createSnapshot');
    expect(snapFail.ok).toBe(false);
    expect(snapFail.message).toContain('Git');

    const gitInitRes = await runCockpitAction(tempDir, 'initGit');
    expect(gitInitRes.ok).toBe(true);
    expect(gitInitRes.snapshot.isGitRepo).toBe(true);

    const rollbackFail = await runCockpitAction(tempDir, 'rollbackLatest');
    expect(rollbackFail.ok).toBe(false);
    expect(rollbackFail.message).toContain('No snapshot available to restore.');

    const ciEmptyRes = await runCockpitAction(tempDir, 'setupCi');
    expect(ciEmptyRes.ok).toBe(false);
  });
});
