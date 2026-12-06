import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isPathWithinDirectory } from '../fs/fsHelpers';
import {
  isPluginDirectory,
  isSameDirectory,
  loadWorkspaceRegistry,
  recordActiveWorkspace,
  resolvePluginDataDir,
} from './workspaceStore';

describe('workspaceStore', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'vg-ws-store-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('resolves plugin data dir from --data-dir, PLUGIN_DATA, ignoring placeholders', () => {
    expect(resolvePluginDataDir(['node', 'server.cjs', '--data-dir=/tmp/custom-vg'], {})).toBe(
      path.resolve('/tmp/custom-vg'),
    );
    expect(resolvePluginDataDir(['node', 'server.cjs', '--data-dir', '/tmp/spaced-vg'], {})).toBe(
      path.resolve('/tmp/spaced-vg'),
    );
    expect(
      resolvePluginDataDir(['node', 'server.cjs', '--data-dir=${PLUGIN_DATA}'], {
        PLUGIN_DATA: '/tmp/env-vg',
      }),
    ).toBe(path.resolve('/tmp/env-vg'));
    expect(
      resolvePluginDataDir(['node', 'server.cjs', '--data-dir=${PLUGIN_DATA}'], {
        PLUGIN_DATA: '${PLUGIN_DATA}',
      }),
    ).toBe(path.join(os.homedir(), '.cache', 'vibeguard'));
    expect(
      resolvePluginDataDir([], {}, { homedir: () => '', tmpdir: () => '/tmp', getUid: () => 1234 }),
    ).toBe(path.join('/tmp', 'vibeguard-plugin-data-1234'));
    expect(
      resolvePluginDataDir(
        [],
        {},
        {
          homedir: () => {
            throw new Error('no home');
          },
          tmpdir: () => '/tmp',
          getUid: () => 1234,
        },
      ),
    ).toBe(path.join('/tmp', 'vibeguard-plugin-data-1234'));
  });

  it('detects symlinked plugin directories via realpath', async () => {
    const realPlugin = path.join(tempDir, 'real-plugin');
    const symlinkPlugin = path.join(tempDir, 'linked-plugin');
    mkdirSync(realPlugin);
    symlinkSync(realPlugin, symlinkPlugin);

    expect(await isSameDirectory(realPlugin, symlinkPlugin)).toBe(true);
    expect(await isPluginDirectory(symlinkPlugin, realPlugin)).toBe(true);
    expect(await isPluginDirectory(realPlugin, symlinkPlugin)).toBe(true);
  });

  it('records active workspace, deduplicates recent entries, ignores pluginRoot, and prunes deleted dirs', async () => {
    const dataDir = path.join(tempDir, 'data');
    const pluginDir = path.join(tempDir, 'plugin');
    const projA = path.join(tempDir, 'proj-a');
    const projB = path.join(tempDir, 'proj-b');
    mkdirSync(pluginDir);
    mkdirSync(projA);
    mkdirSync(projB);

    await recordActiveWorkspace(dataDir, pluginDir, { pluginRoot: pluginDir });
    const afterPluginAttempt = await loadWorkspaceRegistry(dataDir);
    expect(afterPluginAttempt.activeWorkspace).toBeUndefined();
    expect(afterPluginAttempt.recentWorkspaces).toEqual([]);

    await recordActiveWorkspace(dataDir, projA, { pluginRoot: pluginDir });
    await recordActiveWorkspace(dataDir, projB, { pluginRoot: pluginDir });
    await recordActiveWorkspace(dataDir, projA, { pluginRoot: pluginDir });

    const loaded = await loadWorkspaceRegistry(dataDir);
    expect(loaded.activeWorkspace).toBe(path.resolve(projA));
    expect(loaded.recentWorkspaces).toEqual([path.resolve(projA), path.resolve(projB)]);

    rmSync(projA, { recursive: true, force: true });
    const pruned = await loadWorkspaceRegistry(dataDir);
    expect(pruned.recentWorkspaces).toEqual([path.resolve(projB)]);
    expect(pruned.activeWorkspace).toBe(path.resolve(projB));
  });

  it('serializes concurrent recordActiveWorkspace writes without losing entries and validates path containment', async () => {
    const dataDir = path.join(tempDir, 'concurrent-data');
    const dirs = ['ws-1', 'ws-2', 'ws-3', 'ws-4'].map((name) => {
      const full = path.join(tempDir, name);
      mkdirSync(full);
      return full;
    });
    const nested = path.join(dirs[0]!, 'packages', 'web');
    mkdirSync(nested, { recursive: true });

    await Promise.all(dirs.map((dir) => recordActiveWorkspace(dataDir, dir)));
    const loaded = await loadWorkspaceRegistry(dataDir);
    for (const dir of dirs) {
      expect(loaded.recentWorkspaces).toContain(path.resolve(dir));
    }

    expect(await isPathWithinDirectory(nested, dirs[0]!)).toBe(true);
    expect(await isPathWithinDirectory(dirs[1]!, dirs[0]!)).toBe(false);
  });
});
