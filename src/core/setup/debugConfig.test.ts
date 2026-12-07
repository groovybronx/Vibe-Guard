import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectWorkspaceStack, writeLaunchConfig } from './debugConfig';

describe('debugConfig', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'vibeguard-debugcfg-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('detects workspace stack from package.json and Python manifests', async () => {
    expect(await detectWorkspaceStack(tempDir)).toBe('nodejs');

    writeFileSync(path.join(tempDir, 'pyproject.toml'), '[project]\nname = "demo"\n', 'utf8');
    expect(await detectWorkspaceStack(tempDir)).toBe('python');

    writeFileSync(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ dependencies: { next: '15.0.0' } }),
      'utf8',
    );
    expect(await detectWorkspaceStack(tempDir)).toBe('nextjs');

    writeFileSync(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ devDependencies: { vite: '6.0.0' } }),
      'utf8',
    );
    expect(await detectWorkspaceStack(tempDir)).toBe('vite');

    writeFileSync(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ engines: { vscode: '^1.95.0' } }),
      'utf8',
    );
    expect(await detectWorkspaceStack(tempDir)).toBe('vscode-extension');
  });

  it('creates .vscode/launch.json and respects overwrite flag', async () => {
    const first = await writeLaunchConfig(tempDir, 'python');
    expect(first.written).toBe(true);
    expect(first.alreadyExists).toBe(false);
    const launchPath = path.join(tempDir, '.vscode', 'launch.json');
    expect(first.filePath).toBe(launchPath);
    expect(readFileSync(launchPath, 'utf8')).toContain('debugpy');

    writeFileSync(launchPath, '{"custom":true}\n', 'utf8');

    const skipped = await writeLaunchConfig(tempDir, 'nextjs', false);
    expect(skipped.written).toBe(false);
    expect(skipped.alreadyExists).toBe(true);
    expect(readFileSync(launchPath, 'utf8')).toBe('{"custom":true}\n');

    const overwritten = await writeLaunchConfig(tempDir, 'nextjs', true);
    expect(overwritten.written).toBe(true);
    expect(overwritten.alreadyExists).toBe(true);
    expect(readFileSync(launchPath, 'utf8')).toContain('Next.js');
  });
});
