import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { STACK_PROFILES } from '../stacks/stackRegistry';
import { buildPolyglotGitignore } from './gitignoreGenerator';
import {
  applyWorkspaceQualityBaseline,
  buildEditorConfig,
  hasWorkspaceQualityBaseline,
  mergeVscodeExtensions,
  mergeVscodeSettings,
} from './workspaceQuality';

describe('gitignoreGenerator & workspaceQuality', () => {
  it('fetches GitHub gitignore templates and preserves existing rules without duplicates', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/Node')) {
        return new Response(JSON.stringify({ source: '# Logs\nlogs\nnode_modules/\n' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const result = await buildPolyglotGitignore(
      [STACK_PROFILES.node],
      'node_modules/\ncustom-secret.txt\n',
      { fetchImpl: mockFetch },
    );

    expect(result.changed).toBe(true);
    expect(result.usedOfflineFallback).toBe(false);
    expect(result.templatesUsed).toEqual(['Node']);
    expect(result.warnings).toEqual([]);
    expect(result.nextContent).toContain('.env');
    expect(result.nextContent).toContain('custom-secret.txt');
    expect(result.nextContent).toContain('logs');
    // node_modules/ must appear only once
    expect(result.nextContent.match(/node_modules\//g)).toHaveLength(1);
  });

  it('surfaces explicit warning and offline fallback when GitHub gitignore API fails', async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error('Network unreachable');
    };

    const result = await buildPolyglotGitignore([STACK_PROFILES.python], null, {
      fetchImpl: failingFetch,
    });

    expect(result.changed).toBe(true);
    expect(result.usedOfflineFallback).toBe(true);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.nextContent).toContain('.env');
    expect(result.nextContent).toContain('__pycache__/');
    expect(result.nextContent).toContain('.venv/');
  });

  it('builds polyglot .editorconfig with stack-specific indentation overrides', () => {
    const cfg = buildEditorConfig([STACK_PROFILES.node, STACK_PROFILES.python, STACK_PROFILES.go]);
    expect(cfg).toContain('indent_size = 2');
    expect(cfg).toContain('[*.py]');
    expect(cfg).toContain('indent_size = 4');
    expect(cfg).toContain('[*.go]');
    expect(cfg).toContain('indent_style = tab');
  });

  it('merges VS Code settings and extensions non-destructively and guards malformed JSON', () => {
    const settingsRes = mergeVscodeSettings(
      '{\n  "editor.formatOnSave": false,\n  "tabSize": 4\n}\n',
    );
    expect(settingsRes.changed).toBe(true);
    const parsed = JSON.parse(settingsRes.nextContent) as Record<string, unknown>;
    expect(parsed['editor.formatOnSave']).toBe(false);
    expect(parsed['tabSize']).toBe(4);
    expect(parsed['files.eol']).toBe('\n');

    const badSettings = mergeVscodeSettings('{ broken json');
    expect(badSettings.changed).toBe(false);
    expect(badSettings.parseError).toBeDefined();

    const extRes = mergeVscodeExtensions(
      JSON.stringify({ recommendations: ['esbenp.prettier-vscode'] }),
      [STACK_PROFILES.node, STACK_PROFILES.go],
    );
    expect(extRes.changed).toBe(true);
    expect(extRes.added).toEqual([
      'editorconfig.editorconfig',
      'dbaeumer.vscode-eslint',
      'golang.go',
    ]);
  });

  it('parses VS Code JSONC settings and extensions with comments and trailing commas', () => {
    const jsoncSettings = [
      '{',
      '  // Preserve user preference and URL',
      '  "editor.formatOnSave": false,',
      '  "custom.docsUrl": "https://example.com//docs",',
      '  /* trailing comma below */',
      '  "tabSize": 2,',
      '}',
    ].join('\n');

    const settingsRes = mergeVscodeSettings(jsoncSettings);
    expect(settingsRes.parseError).toBeUndefined();
    expect(settingsRes.changed).toBe(true);
    const parsedSettings = JSON.parse(settingsRes.nextContent) as Record<
      string,
      string | number | boolean
    >;
    expect(parsedSettings['editor.formatOnSave']).toBe(false);
    expect(parsedSettings['custom.docsUrl']).toBe('https://example.com//docs');
    expect(parsedSettings['files.eol']).toBe('\n');

    const jsoncExtensions = [
      '{',
      '  // Recommended extensions',
      '  "recommendations": [',
      '    "esbenp.prettier-vscode",',
      '  ],',
      '}',
    ].join('\n');
    const extRes = mergeVscodeExtensions(jsoncExtensions, [STACK_PROFILES.node]);
    expect(extRes.parseError).toBeUndefined();
    expect(extRes.changed).toBe(true);
    expect(extRes.added).toEqual(['editorconfig.editorconfig', 'dbaeumer.vscode-eslint']);
  });

  it('applies full workspace quality baseline idempotently', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-quality-'));
    try {
      await writeFile(path.join(tmpDir, 'go.mod'), 'module example.com/app\n', 'utf8');
      const mockFetch: typeof fetch = async () =>
        new Response(JSON.stringify({ source: '*.exe\nbin/\n' }), { status: 200 });

      const first = await applyWorkspaceQualityBaseline(tmpDir, [STACK_PROFILES.go], {
        fetchImpl: mockFetch,
      });
      expect(first.touchedFiles).toEqual([
        '.editorconfig',
        '.vscode/settings.json',
        '.vscode/extensions.json',
        '.gitignore',
      ]);

      const gitignore = await readFile(path.join(tmpDir, '.gitignore'), 'utf8');
      expect(gitignore).toContain('.env');
      expect(gitignore).toContain('*.exe');

      const second = await applyWorkspaceQualityBaseline(tmpDir, [STACK_PROFILES.go], {
        fetchImpl: mockFetch,
      });
      expect(second.touchedFiles).toEqual([]);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('checks baseline presence, builds 4-space EditorConfig for non-Node stacks, and surfaces malformed JSON warnings', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vibeguard-quality-warn-'));
    try {
      expect(await hasWorkspaceQualityBaseline(tmpDir)).toBe(false);

      const rustJavaEditorConfig = buildEditorConfig([STACK_PROFILES.rust, STACK_PROFILES.java]);
      expect(rustJavaEditorConfig).toContain('[*.{rs,java,kt}]');
      expect(rustJavaEditorConfig).toContain('indent_size = 4');

      await mkdir(path.join(tmpDir, '.vscode'), { recursive: true });
      await writeFile(path.join(tmpDir, '.vscode', 'settings.json'), '{ invalid json', 'utf8');

      const res = await applyWorkspaceQualityBaseline(tmpDir, [STACK_PROFILES.generic]);
      expect(res.warnings.some((w) => w.includes('.vscode/settings.json'))).toBe(true);
      expect(await hasWorkspaceQualityBaseline(tmpDir)).toBe(true);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
