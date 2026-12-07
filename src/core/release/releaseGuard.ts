import { detectStacksFromEntries } from '../stacks/stackRegistry';
import type { ReleaseType } from '../types';

export type { ReleaseType };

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

interface ParsedPackageVersion {
  version?: string | number | boolean | null;
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

function extractNodeVersion(packageJsonContent: string | null | undefined): string {
  if (!packageJsonContent) {
    return '0.1.0';
  }
  try {
    const parsed = JSON.parse(packageJsonContent) as ParsedPackageVersion;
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
  const lines = content.split(/\r?\n/);
  let currentSection = '';
  const targetSections = new Set(['project', 'tool.poetry', 'package']);
  let hasTargetSection = false;
  let topLevelVersion: string | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const sectionMatch = line.match(/^\[([^\]]+)\]$/);
    if (sectionMatch?.[1]) {
      currentSection = sectionMatch[1].trim();
      if (targetSections.has(currentSection)) {
        hasTargetSection = true;
      }
      continue;
    }
    const versionMatch = line.match(/^version\s*=\s*["']([^"']+)["']/);
    if (versionMatch?.[1] && versionMatch[1].trim().length > 0) {
      if (targetSections.has(currentSection)) {
        return versionMatch[1].trim();
      }
      if (currentSection === '' && topLevelVersion === null) {
        topLevelVersion = versionMatch[1].trim();
      }
    }
  }

  return !hasTargetSection && topLevelVersion ? topLevelVersion : '0.1.0';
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

function extractVersionForReleaseType(
  releaseType: ReleaseType,
  packageJsonContent?: string | null,
  pyprojectContent?: string | null,
  extraManifests?: {
    cargoToml?: string | null;
    pubspecYaml?: string | null;
  },
): string {
  if (releaseType === 'node') {
    return extractNodeVersion(packageJsonContent);
  }
  if (releaseType === 'python') {
    return extractTomlVersion(pyprojectContent);
  }
  if (releaseType === 'rust') {
    return extractTomlVersion(extraManifests?.cargoToml);
  }
  if (releaseType === 'dart') {
    return extractYamlVersion(extraManifests?.pubspecYaml);
  }
  return '0.1.0';
}

/**
 * Infers the release-please profile (`node`, `python`, `go`, `rust`, `php`, `dart`, or `simple`)
 * and current version using the central `stackRegistry`.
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
  const effectiveEntries = new Set(files.map(normalizePath));

  if (packageJsonContent) {
    effectiveEntries.add('package.json');
  }
  if (pyprojectContent) {
    effectiveEntries.add('pyproject.toml');
  }
  if (extraManifests?.cargoToml) {
    effectiveEntries.add('Cargo.toml');
  }
  if (extraManifests?.pubspecYaml) {
    effectiveEntries.add('pubspec.yaml');
  }

  const detected = detectStacksFromEntries([...effectiveEntries]);
  const selectedStack =
    detected.all.find((stack) => stack.releasePleaseType !== 'simple') ?? detected.primary;
  const releaseType = selectedStack.releasePleaseType;

  return {
    releaseType,
    version: extractVersionForReleaseType(
      releaseType,
      packageJsonContent,
      pyprojectContent,
      extraManifests,
    ),
  };
}

/**
 * Checks whether release-please workflow/config and CHANGELOG.md already exist.
 */
export function inspectReleaseSetup(existingPaths: readonly string[]): ReleaseSetupStatus {
  const normalized = new Set(existingPaths.map(normalizePath));
  const hasWorkflowOrConfig =
    normalized.has('.github/workflows/release-please.yml') ||
    normalized.has('.github/workflows/release-please.yaml') ||
    normalized.has('release-please-config.json') ||
    normalized.has('.release-please-manifest.json');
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
  const branch = defaultBranch.trim().split(/\r?\n/)[0]?.trim() || 'main';

  const workflowYaml = [
    'name: Release Please',
    '',
    'on:',
    '  workflow_dispatch:',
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
