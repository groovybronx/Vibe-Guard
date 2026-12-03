import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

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
 * Writes `.github/workflows/ci.yml` adapted to the workspace's `package.json` scripts.
 * Refuses to overwrite an existing `ci.yml` unless `overwrite` is explicitly true.
 */
export async function writeGithubCiWorkflow(
  workspaceRoot: string,
  overwrite = false,
): Promise<WriteWorkflowResult> {
  const workflowsDir = path.join(workspaceRoot, '.github', 'workflows');
  const ciPath = path.join(workflowsDir, 'ci.yml');
  const exists = await fileExists(ciPath);

  const [hasPnpmLock, hasYarnLock, scripts] = await Promise.all([
    fileExists(path.join(workspaceRoot, 'pnpm-lock.yaml')),
    fileExists(path.join(workspaceRoot, 'yarn.lock')),
    getWorkspaceCiScripts(workspaceRoot),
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

  if (scripts.length === 0) {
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
  const yaml = buildGithubCiWorkflow(scripts, packageManager);
  await writeFile(ciPath, yaml, 'utf8');

  return {
    written: true,
    alreadyExists: exists,
    noScriptsDetected: false,
    filePath: ciPath,
    scripts,
    packageManager,
  };
}
