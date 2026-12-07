import { mkdir, readdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { fileExists, isEnoentError, readFileIfExists } from '../fs/fsHelpers';
import { detectWorkspaceStacks, type StackProfile } from '../stacks/stackRegistry';

export type PackageManager = 'npm' | 'pnpm' | 'yarn';

export const CANDIDATE_CI_SCRIPTS = ['typecheck', 'lint', 'test', 'build'] as const;

const NON_CI_WORKFLOW_NAMES = new Set([
  'release-please.yml',
  'release-please.yaml',
  'release.yml',
  'release.yaml',
]);

export interface WriteWorkflowResult {
  written: boolean;
  alreadyExists: boolean;
  noScriptsDetected: boolean;
  filePath: string;
  scripts: string[];
  packageManager: PackageManager;
}

interface ParsedPackageJson {
  scripts?: Record<string, string | number | boolean | null | undefined>;
}

/**
 * Detects the workspace package manager from lockfile presence.
 */
export function detectPackageManager(flags: {
  hasPnpmLock?: boolean;
  hasYarnLock?: boolean;
}): PackageManager {
  if (flags.hasPnpmLock) {
    return 'pnpm';
  }
  if (flags.hasYarnLock) {
    return 'yarn';
  }
  return 'npm';
}

/**
 * Detects which standard CI scripts (`typecheck`, `lint`, `test`, `build`)
 * actually exist in `package.json`.
 */
export function detectAvailableCiScripts(packageJsonContent: string | null): string[] {
  if (!packageJsonContent || packageJsonContent.trim().length === 0) {
    return [];
  }

  try {
    const pkg = JSON.parse(packageJsonContent) as ParsedPackageJson;
    const scripts = pkg.scripts;
    if (!scripts || typeof scripts !== 'object' || Array.isArray(scripts)) {
      return [];
    }

    return CANDIDATE_CI_SCRIPTS.filter((name) => {
      const value = scripts[name];
      return typeof value === 'string' && value.trim().length > 0;
    });
  } catch {
    return [];
  }
}

function getNodeInstallCommand(packageManager: PackageManager): string {
  if (packageManager === 'pnpm') {
    return 'pnpm install --frozen-lockfile';
  }
  if (packageManager === 'yarn') {
    return 'yarn install --frozen-lockfile';
  }
  return 'npm ci';
}

function getNodeScriptCommand(packageManager: PackageManager, script: string): string {
  return packageManager === 'yarn' ? `yarn ${script}` : `${packageManager} run ${script}`;
}

function buildNodeCiSteps(
  scripts: readonly string[],
  packageManager: PackageManager,
  includeStepNames: boolean,
  hasLockfile = true,
): string[] {
  const steps: string[] = [];

  if (includeStepNames) {
    steps.push('      - name: Checkout repository', '        uses: actions/checkout@v4', '');
    if (packageManager === 'pnpm') {
      steps.push(
        '      - name: Setup pnpm',
        '        uses: pnpm/action-setup@v4',
        '        with:',
        '          version: 9',
        '',
      );
    }
    steps.push(
      '      - name: Setup Node.js 22',
      '        uses: actions/setup-node@v4',
      '        with:',
      '          node-version: 22',
      ...(hasLockfile ? [`          cache: ${packageManager}`] : []),
      '',
      '      - name: Install dependencies',
      `        run: ${getNodeInstallCommand(packageManager)}`,
    );
    for (const script of scripts) {
      const stepName = script.charAt(0).toUpperCase() + script.slice(1);
      steps.push(
        '',
        `      - name: ${stepName}`,
        `        run: ${getNodeScriptCommand(packageManager, script)}`,
      );
    }
    return steps;
  }

  steps.push('      - uses: actions/checkout@v4');
  if (packageManager === 'pnpm') {
    steps.push('      - uses: pnpm/action-setup@v4', '        with:', '          version: 9');
  }
  steps.push(
    '      - uses: actions/setup-node@v4',
    '        with:',
    '          node-version: 22',
    ...(hasLockfile ? [`          cache: ${packageManager}`] : []),
    `      - run: ${getNodeInstallCommand(packageManager)}`,
  );
  for (const script of scripts) {
    steps.push(`      - run: ${getNodeScriptCommand(packageManager, script)}`);
  }
  return steps;
}

/**
 * Builds the shared CI workflow header with PR/push triggers and PR concurrency cancellation.
 */
function buildCiWorkflowHeader(defaultBranch = 'main'): string[] {
  const branch = defaultBranch.trim() || 'main';
  return [
    'name: CI',
    '',
    'on:',
    '  push:',
    '    branches:',
    `      - ${branch}`,
    '  pull_request:',
    '',
    'concurrency:',
    '  group: ci-${{ github.workflow }}-${{ github.ref }}',
    "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
    '',
    'jobs:',
  ];
}

/**
 * Generates a minimal, valid `.github/workflows/ci.yml` containing only
 * the scripts actually present in `package.json`.
 * Returns `null` when `scripts` is empty.
 */
export function buildGithubCiWorkflow(
  scripts: readonly string[],
  packageManager: PackageManager,
  options?: { defaultBranch?: string; hasLockfile?: boolean },
): string | null {
  if (scripts.length === 0) {
    return null;
  }
  const lines: string[] = [
    ...buildCiWorkflowHeader(options?.defaultBranch),
    '  validate:',
    '    runs-on: ubuntu-latest',
    '',
    '    steps:',
    ...buildNodeCiSteps(scripts, packageManager, true, options?.hasLockfile ?? true),
  ];

  return `${lines.join('\n')}\n`;
}

/**
 * Returns true if `.github/workflows/` already contains at least one CI workflow file
 * (excluding release-only workflows such as `release-please.yml` and `release.yml`).
 */
export async function hasGithubWorkflow(workspaceRoot: string): Promise<boolean> {
  const workflowsDir = path.join(workspaceRoot, '.github', 'workflows');
  try {
    const entries = await readdir(workflowsDir);
    return entries.some((name) => {
      const lower = name.toLowerCase();
      if (!lower.endsWith('.yml') && !lower.endsWith('.yaml')) {
        return false;
      }
      return !NON_CI_WORKFLOW_NAMES.has(lower);
    });
  } catch (error) {
    if (isEnoentError(error as Error)) {
      return false;
    }
    throw error;
  }
}

/**
 * Inspects `package.json` at `workspaceRoot` and returns detectable CI scripts.
 */
export async function getWorkspaceCiScripts(workspaceRoot: string): Promise<string[]> {
  const content = await readFileIfExists(path.join(workspaceRoot, 'package.json'));
  return detectAvailableCiScripts(content);
}

/**
 * Builds a polyglot `.github/workflows/ci.yml` covering all detected stacks.
 * Returns `null` when no stack has actionable CI checks.
 */
export function buildPolyglotGithubCiWorkflow(
  stacks: readonly StackProfile[],
  nodeOptions?: {
    scripts: readonly string[];
    packageManager: PackageManager;
    defaultBranch?: string;
    hasLockfile?: boolean;
  },
): string | null {
  const jobs: string[] = [];

  for (const stack of stacks) {
    if (stack.id === 'node') {
      const scripts = nodeOptions?.scripts ?? [];
      const pm = nodeOptions?.packageManager ?? 'npm';
      if (scripts.length === 0) {
        continue;
      }
      const nodeLines = [
        '  node:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        ...buildNodeCiSteps(scripts, pm, false, nodeOptions?.hasLockfile ?? true),
      ];
      jobs.push(nodeLines.join('\n'));
    } else if (stack.id === 'python') {
      jobs.push(
        [
          '  python:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '      - uses: actions/setup-python@v5',
          '        with:',
          "          python-version: '3.12'",
          '      - run: if [ -f requirements.txt ]; then pip install -r requirements.txt; elif [ -f pyproject.toml ]; then pip install -e .; fi',
          '      - run: pip install ruff pytest',
          '      - run: ruff check .',
          '      - run: pytest',
        ].join('\n'),
      );
    } else if (stack.id === 'go') {
      jobs.push(
        [
          '  go:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '      - uses: actions/setup-go@v5',
          '        with:',
          "          go-version: '1.23'",
          '      - run: go vet ./...',
          '      - run: go test ./...',
        ].join('\n'),
      );
    } else if (stack.id === 'rust') {
      jobs.push(
        [
          '  rust:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '      - uses: dtolnay/rust-toolchain@stable',
          '      - run: cargo clippy --all-targets',
          '      - run: cargo test',
        ].join('\n'),
      );
    } else if (stack.id === 'php') {
      jobs.push(
        [
          '  php:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '      - uses: shivammathur/setup-php@v2',
          '        with:',
          "          php-version: '8.3'",
          '      - run: composer install --no-interaction',
          '      - run: if [ -x vendor/bin/pint ]; then vendor/bin/pint --test; fi',
          '      - run: if [ -x vendor/bin/phpunit ]; then vendor/bin/phpunit; fi',
        ].join('\n'),
      );
    } else if (stack.id === 'dart') {
      jobs.push(
        [
          '  dart:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '      - uses: dart-lang/setup-dart@v1',
          '      - run: dart analyze',
          '      - run: dart test',
        ].join('\n'),
      );
    } else if (stack.id === 'dotnet') {
      jobs.push(
        [
          '  dotnet:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '      - uses: actions/setup-dotnet@v4',
          '      - run: dotnet test',
        ].join('\n'),
      );
    } else if (stack.id === 'java') {
      jobs.push(
        [
          '  java:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '      - uses: actions/setup-java@v4',
          '        with:',
          '          distribution: temurin',
          "          java-version: '21'",
          '      - run: if [ -x ./mvnw ]; then ./mvnw test; elif [ -x ./gradlew ]; then ./gradlew test; fi',
        ].join('\n'),
      );
    }
  }

  if (jobs.length === 0) {
    return null;
  }

  return [...buildCiWorkflowHeader(nodeOptions?.defaultBranch), jobs.join('\n\n'), ''].join('\n');
}

/**
 * Returns true if the workspace has detectable CI checks (Node scripts or non-generic stacks).
 */
export async function hasDetectableCi(workspaceRoot: string): Promise<boolean> {
  const [scripts, detected] = await Promise.all([
    getWorkspaceCiScripts(workspaceRoot),
    detectWorkspaceStacks(workspaceRoot),
  ]);
  if (scripts.length > 0) {
    return true;
  }
  return detected.all.some((s) => s.id !== 'node' && s.id !== 'generic');
}

/**
 * Writes `.github/workflows/ci.yml` adapted to the workspace's detected stacks and scripts.
 * Refuses to overwrite an existing `ci.yml` unless `overwrite` is explicitly true.
 */
export async function writeGithubCiWorkflow(
  workspaceRoot: string,
  overwrite = false,
  defaultBranch = 'main',
): Promise<WriteWorkflowResult> {
  const workflowsDir = path.join(workspaceRoot, '.github', 'workflows');
  const ciPath = path.join(workflowsDir, 'ci.yml');
  const ciYamlPath = path.join(workflowsDir, 'ci.yaml');
  const [hasCiYml, hasCiYaml] = await Promise.all([fileExists(ciPath), fileExists(ciYamlPath)]);
  const exists = hasCiYml || hasCiYaml;
  const targetPath = hasCiYaml && !hasCiYml ? ciYamlPath : ciPath;

  const [hasNpmLock, hasPnpmLock, hasYarnLock, scripts, detected] = await Promise.all([
    fileExists(path.join(workspaceRoot, 'package-lock.json')),
    fileExists(path.join(workspaceRoot, 'pnpm-lock.yaml')),
    fileExists(path.join(workspaceRoot, 'yarn.lock')),
    getWorkspaceCiScripts(workspaceRoot),
    detectWorkspaceStacks(workspaceRoot),
  ]);
  const packageManager = detectPackageManager({ hasPnpmLock, hasYarnLock });
  const hasLockfile = hasNpmLock || hasPnpmLock || hasYarnLock;
  const hasNonNodeStack = detected.all.some((s) => s.id !== 'node' && s.id !== 'generic');

  if (exists && !overwrite) {
    return {
      written: false,
      alreadyExists: true,
      noScriptsDetected: scripts.length === 0 && !hasNonNodeStack,
      filePath: targetPath,
      scripts,
      packageManager,
    };
  }

  const yaml = !hasNonNodeStack
    ? buildGithubCiWorkflow(scripts, packageManager, { defaultBranch, hasLockfile })
    : buildPolyglotGithubCiWorkflow(detected.all, {
        scripts,
        packageManager,
        defaultBranch,
        hasLockfile,
      });

  if (!yaml) {
    return {
      written: false,
      alreadyExists: exists,
      noScriptsDetected: true,
      filePath: targetPath,
      scripts,
      packageManager,
    };
  }

  await mkdir(workflowsDir, { recursive: true });
  await writeFile(targetPath, yaml, 'utf8');

  return {
    written: true,
    alreadyExists: exists,
    noScriptsDetected: false,
    filePath: targetPath,
    scripts: scripts.length > 0 ? scripts : detected.all.map((s) => s.displayName),
    packageManager,
  };
}
