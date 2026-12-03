import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { detectWorkspaceStacks, type StackProfile } from '../stacks/stackRegistry';

export type PackageManager = 'npm' | 'pnpm' | 'yarn';

export const CANDIDATE_CI_SCRIPTS = ['typecheck', 'lint', 'test', 'build'] as const;

export interface WriteWorkflowResult {
  written: boolean;
  alreadyExists: boolean;
  noScriptsDetected: boolean;
  filePath: string;
  scripts: string[];
  packageManager: PackageManager;
}

interface ParsedPackageJson {
  scripts?: Record<string, unknown>;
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
    if (!scripts || typeof scripts !== 'object') {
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

/**
 * Generates a minimal, valid `.github/workflows/ci.yml` containing only
 * the scripts actually present in `package.json`.
 */
export function buildGithubCiWorkflow(
  scripts: readonly string[],
  packageManager: PackageManager,
): string {
  const lines: string[] = [
    'name: CI',
    '',
    'on:',
    '  push:',
    '    branches:',
    '      - main',
    '  pull_request:',
    '',
    'jobs:',
    '  validate:',
    '    runs-on: ubuntu-latest',
    '',
    '    steps:',
    '      - name: Checkout repository',
    '        uses: actions/checkout@v4',
    '',
  ];

  if (packageManager === 'pnpm') {
    lines.push(
      '      - name: Setup pnpm',
      '        uses: pnpm/action-setup@v4',
      '        with:',
      '          version: 9',
      '',
    );
  }

  lines.push(
    '      - name: Setup Node.js 22',
    '        uses: actions/setup-node@v4',
    '        with:',
    '          node-version: 22',
    `          cache: ${packageManager}`,
    '',
  );

  const installCmd =
    packageManager === 'pnpm'
      ? 'pnpm install --frozen-lockfile'
      : packageManager === 'yarn'
        ? 'yarn install --frozen-lockfile'
        : 'npm ci';

  lines.push('      - name: Install dependencies', `        run: ${installCmd}`);

  for (const script of scripts) {
    const stepName = script.charAt(0).toUpperCase() + script.slice(1);
    const runCmd = packageManager === 'yarn' ? `yarn ${script}` : `${packageManager} run ${script}`;
    lines.push('', `      - name: ${stepName}`, `        run: ${runCmd}`);
  }

  return `${lines.join('\n')}\n`;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns true if `.github/workflows/` already contains at least one YAML workflow file.
 */
export async function hasGithubWorkflow(workspaceRoot: string): Promise<boolean> {
  const workflowsDir = path.join(workspaceRoot, '.github', 'workflows');
  try {
    const entries = await readdir(workflowsDir);
    return entries.some((name) => name.endsWith('.yml') || name.endsWith('.yaml'));
  } catch {
    return false;
  }
}

/**
 * Inspects `package.json` at `workspaceRoot` and returns detectable CI scripts.
 */
export async function getWorkspaceCiScripts(workspaceRoot: string): Promise<string[]> {
  try {
    const content = await readFile(path.join(workspaceRoot, 'package.json'), 'utf8');
    return detectAvailableCiScripts(content);
  } catch {
    return [];
  }
}

/**
 * Builds a polyglot `.github/workflows/ci.yml` covering all detected stacks.
 * Returns `null` when no stack has actionable CI checks.
 */
export function buildPolyglotGithubCiWorkflow(
  stacks: readonly StackProfile[],
  nodeOptions?: { scripts: readonly string[]; packageManager: PackageManager },
): string | null {
  const jobs: string[] = [];

  for (const stack of stacks) {
    if (stack.id === 'node') {
      const scripts = nodeOptions?.scripts ?? [];
      const pm = nodeOptions?.packageManager ?? 'npm';
      if (scripts.length === 0) {
        continue;
      }
      const installCmd =
        pm === 'pnpm'
          ? 'pnpm install --frozen-lockfile'
          : pm === 'yarn'
            ? 'yarn install --frozen-lockfile'
            : 'npm ci';
      const nodeLines = [
        '  node:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - uses: actions/checkout@v4',
      ];
      if (pm === 'pnpm') {
        nodeLines.push(
          '      - uses: pnpm/action-setup@v4',
          '        with:',
          '          version: 9',
        );
      }
      nodeLines.push(
        '      - uses: actions/setup-node@v4',
        '        with:',
        '          node-version: 22',
        `          cache: ${pm}`,
        `      - run: ${installCmd}`,
      );
      for (const script of scripts) {
        const runCmd = pm === 'yarn' ? `yarn ${script}` : `${pm} run ${script}`;
        nodeLines.push(`      - run: ${runCmd}`);
      }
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

  return [
    'name: CI',
    '',
    'on:',
    '  push:',
    '    branches:',
    '      - main',
    '  pull_request:',
    '',
    'jobs:',
    jobs.join('\n\n'),
    '',
  ].join('\n');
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
): Promise<WriteWorkflowResult> {
  const workflowsDir = path.join(workspaceRoot, '.github', 'workflows');
  const ciPath = path.join(workflowsDir, 'ci.yml');
  const exists = await fileExists(ciPath);

  const [hasPnpmLock, hasYarnLock, scripts, detected] = await Promise.all([
    fileExists(path.join(workspaceRoot, 'pnpm-lock.yaml')),
    fileExists(path.join(workspaceRoot, 'yarn.lock')),
    getWorkspaceCiScripts(workspaceRoot),
    detectWorkspaceStacks(workspaceRoot),
  ]);
  const packageManager = detectPackageManager({ hasPnpmLock, hasYarnLock });

  if (exists && !overwrite) {
    return {
      written: false,
      alreadyExists: true,
      noScriptsDetected: false,
      filePath: ciPath,
      scripts,
      packageManager,
    };
  }

  const hasNonNodeStack = detected.all.some((s) => s.id !== 'node' && s.id !== 'generic');
  const yaml = !hasNonNodeStack
    ? scripts.length > 0
      ? buildGithubCiWorkflow(scripts, packageManager)
      : null
    : buildPolyglotGithubCiWorkflow(detected.all, { scripts, packageManager });

  if (!yaml) {
    return {
      written: false,
      alreadyExists: exists,
      noScriptsDetected: true,
      filePath: ciPath,
      scripts,
      packageManager,
    };
  }

  await mkdir(workflowsDir, { recursive: true });
  await writeFile(ciPath, yaml, 'utf8');

  return {
    written: true,
    alreadyExists: exists,
    noScriptsDetected: false,
    filePath: ciPath,
    scripts: scripts.length > 0 ? scripts : detected.all.map((s) => s.displayName),
    packageManager,
  };
}
