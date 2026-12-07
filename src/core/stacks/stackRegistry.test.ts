import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { detectStacksFromEntries, detectWorkspaceStacks } from './stackRegistry';

describe('stackRegistry', () => {
  it('returns generic profile on empty or unrecognized workspace entries', () => {
    const empty = detectStacksFromEntries([]);
    expect(empty.primary.id).toBe('generic');
    expect(empty.all.map((s) => s.id)).toEqual(['generic']);
    expect(empty.isPolyglot).toBe(false);

    const docsOnly = detectStacksFromEntries(['README.md', 'PRD.md']);
    expect(docsOnly.primary.id).toBe('generic');
  });

  it('detects all 8 supported language stacks individually', () => {
    expect(detectStacksFromEntries(['package.json']).primary.id).toBe('node');
    expect(detectStacksFromEntries(['pyproject.toml']).primary.id).toBe('python');
    expect(detectStacksFromEntries(['requirements.txt']).primary.id).toBe('python');
    expect(detectStacksFromEntries(['go.mod']).primary.id).toBe('go');
    expect(detectStacksFromEntries(['Cargo.toml']).primary.id).toBe('rust');
    expect(detectStacksFromEntries(['composer.json']).primary.id).toBe('php');
    expect(detectStacksFromEntries(['pubspec.yaml']).primary.id).toBe('dart');
    expect(detectStacksFromEntries(['MyApp.csproj']).primary.id).toBe('dotnet');
    expect(detectStacksFromEntries(['MyApp.fsproj']).primary.id).toBe('dotnet');
    expect(detectStacksFromEntries(['MySolution.sln']).primary.id).toBe('dotnet');
    expect(detectStacksFromEntries(['pom.xml']).primary.id).toBe('java');
    expect(detectStacksFromEntries(['build.gradle.kts']).primary.id).toBe('java');
  });

  it('detects polyglot repositories with multiple stacks', () => {
    const nodePy = detectStacksFromEntries(['package.json', 'pyproject.toml', 'README.md']);
    expect(nodePy.isPolyglot).toBe(true);
    expect(nodePy.primary.id).toBe('node');
    expect(nodePy.all.map((s) => s.id)).toEqual(['node', 'python']);

    const nodeGo = detectStacksFromEntries(['package.json', 'go.mod']);
    expect(nodeGo.isPolyglot).toBe(true);
    expect(nodeGo.all.map((s) => s.id)).toEqual(['node', 'go']);
  });

  it('detects stacks from disk and warns on non-ENOENT readdir errors', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'vibeguard-stacks-'));
    try {
      writeFileSync(path.join(tmpDir, 'Cargo.toml'), '[package]\nname = "demo"\n', 'utf8');
      writeFileSync(path.join(tmpDir, 'package.json'), '{"name":"demo"}\n', 'utf8');

      const detected = await detectWorkspaceStacks(tmpDir);
      expect(detected.isPolyglot).toBe(true);
      expect(detected.all.map((s) => s.id)).toEqual(['node', 'rust']);

      const missing = await detectWorkspaceStacks(path.join(tmpDir, 'does-not-exist'));
      expect(missing.primary.id).toBe('generic');

      if (process.platform !== 'win32' && process.getuid?.() !== 0) {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        chmodSync(tmpDir, 0o000);
        try {
          const unreadable = await detectWorkspaceStacks(tmpDir);
          expect(unreadable.primary.id).toBe('generic');
          expect(warnSpy).toHaveBeenCalledOnce();
        } finally {
          chmodSync(tmpDir, 0o755);
          warnSpy.mockRestore();
        }
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
