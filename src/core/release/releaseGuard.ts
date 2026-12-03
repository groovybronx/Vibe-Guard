export type ReleaseType = 'node' | 'python' | 'go' | 'rust' | 'php' | 'dart' | 'simple';

export interface ReleaseProjectProfile {
  releaseType: ReleaseType;
  version: string;
}

export interface ReleaseSetupStatus {
  hasWorkflowOrConfig: boolean;
  hasChangelog: boolean;
  isConfigured: boolean;
}

export interface GeneratedReleaseFiles {
  workflowYaml: string;
  configJson: string;
  manifestJson: string;
  changelogMd: string | null;
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

function extractNodeVersion(packageJsonContent: string | null | undefined): string {
  if (!packageJsonContent) {
    return '0.1.0';
  }
  try {
    const parsed = JSON.parse(packageJsonContent) as { version?: unknown };
    if (typeof parsed.version === 'string' && parsed.version.trim().length > 0) {
      return parsed.version.trim();
    }
  } catch {
    // Ignore malformed package.json and fallback to 0.1.0
  }
  return '0.1.0';
}

function extractTomlVersion(content: string | null | undefined): string {
  if (!content) {
    return '0.1.0';
  }
  const match = content.match(/^\s*version\s*=\s*["']([^"']+)["']/m);
  if (match?.[1] && match[1].trim().length > 0) {
    return match[1].trim();
  }
  return '0.1.0';
}

function extractYamlVersion(content: string | null | undefined): string {
  if (!content) {
    return '0.1.0';
  }
  const match = content.match(/^\s*version\s*:\s*["']?([^"'\s]+)["']?/m);
  if (match?.[1] && match[1].trim().length > 0) {
    return match[1].trim();
  }
  return '0.1.0';
}

/**
 * Infers the release-please profile (`node`, `python`, `go`, `rust`, `php`, `dart`, or `simple`)
 * and current version.
 */
export function detectReleaseProjectProfile(
  files: readonly string[],
  packageJsonContent?: string | null,
  pyprojectContent?: string | null,
  extraManifests?: {
    cargoToml?: string | null;
    pubspecYaml?: string | null;
  },
): ReleaseProjectProfile {
  const normalized = new Set(files.map(normalizePath));

  if (normalized.has('package.json') || Boolean(packageJsonContent)) {
    return {
      releaseType: 'node',
      version: extractNodeVersion(packageJsonContent),
    };
  }

  if (normalized.has('pyproject.toml') || Boolean(pyprojectContent)) {
    return {
      releaseType: 'python',
      version: extractTomlVersion(pyprojectContent),
    };
  }

  if (normalized.has('go.mod')) {
    return {
      releaseType: 'go',
      version: '0.1.0',
    };
  }

  if (normalized.has('Cargo.toml') || Boolean(extraManifests?.cargoToml)) {
    return {
      releaseType: 'rust',
      version: extractTomlVersion(extraManifests?.cargoToml),
    };
  }

  if (normalized.has('composer.json')) {
    return {
      releaseType: 'php',
      version: '0.1.0',
    };
  }

  if (normalized.has('pubspec.yaml') || Boolean(extraManifests?.pubspecYaml)) {
    return {
      releaseType: 'dart',
      version: extractYamlVersion(extraManifests?.pubspecYaml),
    };
  }

  return {
    releaseType: 'simple',
    version: '0.1.0',
  };
}

/**
 * Checks whether release-please workflow/config and CHANGELOG.md already exist.
 */
export function inspectReleaseSetup(existingPaths: readonly string[]): ReleaseSetupStatus {
  const normalized = new Set(existingPaths.map(normalizePath));
  const hasWorkflowOrConfig =
    normalized.has('.github/workflows/release-please.yml') ||
    normalized.has('release-please-config.json');
  const hasChangelog = normalized.has('CHANGELOG.md');

  return {
    hasWorkflowOrConfig,
    hasChangelog,
    isConfigured: hasWorkflowOrConfig,
  };
}

/**
 * Generates deterministic release-please workflow, config, manifest, and optional initial CHANGELOG.md.
 */
export function generateReleaseGuardFiles(
  profile: ReleaseProjectProfile,
  defaultBranch: string = 'main',
  options?: { hasExistingChangelog?: boolean },
): GeneratedReleaseFiles {
  const branch = defaultBranch.trim() || 'main';

  const workflowYaml = [
    'name: Release Please',
    '',
    'on:',
    '  push:',
    '    branches:',
    `      - ${branch}`,
    '',
    'permissions:',
    '  contents: write',
    '  pull-requests: write',
    '',
    'jobs:',
    '  release-please:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: googleapis/release-please-action@v4',
    '        with:',
    '          config-file: release-please-config.json',
    '          manifest-file: .release-please-manifest.json',
    '',
  ].join('\n');

  const configJson = `${JSON.stringify(
    {
      $schema:
        'https://raw.githubusercontent.com/googleapis/release-please/main/schemas/config.json',
      packages: {
        '.': {
          'release-type': profile.releaseType,
          'changelog-path': 'CHANGELOG.md',
        },
      },
    },
    null,
    2,
  )}\n`;

  const manifestJson = `${JSON.stringify(
    {
      '.': profile.version,
    },
    null,
    2,
  )}\n`;

  const changelogMd = options?.hasExistingChangelog
    ? null
    : [
        '# Changelog',
        '',
        'All notable changes to this project will be documented in this file.',
        '',
        'The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),',
        'and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).',
        '',
        '## [Unreleased]',
        '',
      ].join('\n');

  return {
    workflowYaml,
    configJson,
    manifestJson,
    changelogMd,
  };
}
