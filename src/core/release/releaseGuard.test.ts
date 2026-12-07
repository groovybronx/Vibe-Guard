import { describe, expect, it } from 'vitest';
import {
  detectReleaseProjectProfile,
  generateReleaseGuardFiles,
  inspectReleaseSetup,
} from './releaseGuard';

describe('releaseGuard', () => {
  it('detects node, python, and simple profiles with version extraction', () => {
    const nodeProfile = detectReleaseProjectProfile(
      ['package.json', 'src/index.ts'],
      JSON.stringify({ name: 'app', version: '1.4.2' }),
    );
    expect(nodeProfile).toEqual({ releaseType: 'node', version: '1.4.2' });

    const pythonProfile = detectReleaseProjectProfile(
      ['pyproject.toml', 'main.py'],
      null,
      '[project]\nname = "demo"\nversion = "0.5.0"\n',
    );
    expect(pythonProfile).toEqual({ releaseType: 'python', version: '0.5.0' });

    const requirementsPythonProfile = detectReleaseProjectProfile(['requirements.txt', 'app.py']);
    expect(requirementsPythonProfile).toEqual({ releaseType: 'python', version: '0.1.0' });

    const simpleProfile = detectReleaseProjectProfile(['README.md']);
    expect(simpleProfile).toEqual({ releaseType: 'simple', version: '0.1.0' });
  });

  it('detects go, rust, php, and dart profiles with version extraction', () => {
    expect(detectReleaseProjectProfile(['go.mod', 'main.go'])).toEqual({
      releaseType: 'go',
      version: '0.1.0',
    });

    expect(
      detectReleaseProjectProfile(['Cargo.toml'], null, null, {
        cargoToml: '[package]\nname = "cli"\nversion = "1.2.3"\n',
      }),
    ).toEqual({
      releaseType: 'rust',
      version: '1.2.3',
    });

    expect(detectReleaseProjectProfile(['composer.json'])).toEqual({
      releaseType: 'php',
      version: '0.1.0',
    });

    expect(
      detectReleaseProjectProfile(['pubspec.yaml'], null, null, {
        pubspecYaml: 'name: my_app\nversion: 2.0.1+1\n',
      }),
    ).toEqual({
      releaseType: 'dart',
      version: '2.0.1+1',
    });
  });

  it('inspects existing release-please workflow/config and CHANGELOG.md', () => {
    expect(inspectReleaseSetup(['package.json'])).toEqual({
      hasWorkflowOrConfig: false,
      hasChangelog: false,
      isConfigured: false,
    });

    expect(inspectReleaseSetup(['.github/workflows/release-please.yml', 'CHANGELOG.md'])).toEqual({
      hasWorkflowOrConfig: true,
      hasChangelog: true,
      isConfigured: true,
    });
  });

  it('generates valid workflow YAML, config JSON, manifest JSON, and Keep a Changelog header', () => {
    const generated = generateReleaseGuardFiles({ releaseType: 'node', version: '0.9.0' }, 'main');

    expect(generated.workflowYaml).toContain('googleapis/release-please-action@v4');
    expect(generated.workflowYaml).toContain('workflow_dispatch:');
    expect(generated.workflowYaml).toContain('contents: write');
    expect(generated.workflowYaml).toContain('pull-requests: write');
    expect(generated.workflowYaml).toContain('- main');

    const config = JSON.parse(generated.configJson) as {
      packages: Record<string, { 'release-type': string; 'changelog-path': string }>;
    };
    expect(config.packages['.']?.['release-type']).toBe('node');
    expect(config.packages['.']?.['changelog-path']).toBe('CHANGELOG.md');

    const manifest = JSON.parse(generated.manifestJson) as Record<string, string>;
    expect(manifest['.']).toBe('0.9.0');

    expect(generated.changelogMd).toContain('# Changelog');
    expect(generated.changelogMd).toContain('## [Unreleased]');
  });

  it('does not overwrite an existing CHANGELOG.md', () => {
    const generated = generateReleaseGuardFiles(
      { releaseType: 'simple', version: '0.1.0' },
      'main',
      { hasExistingChangelog: true },
    );

    expect(generated.changelogMd).toBeNull();
  });

  it('scopes TOML version extraction to project/package sections and handles malformed manifests', () => {
    const pyprojectWithDepVersion = [
      '[tool.pytest.ini_options]',
      'version = "9.9.9"',
      '',
      '[project]',
      'name = "demo"',
      'version = "1.2.0"',
    ].join('\n');
    expect(detectReleaseProjectProfile(['pyproject.toml'], null, pyprojectWithDepVersion)).toEqual({
      releaseType: 'python',
      version: '1.2.0',
    });

    const malformedNode = detectReleaseProjectProfile(['package.json'], '{broken');
    expect(malformedNode).toEqual({ releaseType: 'node', version: '0.1.0' });

    const polyglot = detectReleaseProjectProfile(
      ['package.json', 'Cargo.toml'],
      JSON.stringify({ version: '3.1.0' }),
    );
    expect(polyglot).toEqual({ releaseType: 'node', version: '3.1.0' });
  });

  it('recognizes release-please.yaml, manifest, and normalizes paths in inspectReleaseSetup', () => {
    expect(inspectReleaseSetup(['.\\release-please-config.json'])).toEqual({
      hasWorkflowOrConfig: true,
      hasChangelog: false,
      isConfigured: true,
    });

    expect(
      inspectReleaseSetup([
        '.github\\workflows\\release-please.yaml',
        '.release-please-manifest.json',
      ]),
    ).toEqual({
      hasWorkflowOrConfig: true,
      hasChangelog: false,
      isConfigured: true,
    });

    const customBranch = generateReleaseGuardFiles(
      { releaseType: 'python', version: '0.2.0' },
      '  \n',
    );
    expect(customBranch.workflowYaml).toContain('- main');
  });
});
