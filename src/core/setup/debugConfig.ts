import { mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { fileExists, readFileIfExists } from '../fs/fsHelpers';
import { detectWorkspaceStacks } from '../stacks/stackRegistry';

export type DetectedStack = 'vscode-extension' | 'nextjs' | 'vite' | 'nodejs' | 'python';

export interface StackDetectionInput {
  packageJsonContent?: string | null;
  hasPyproject?: boolean;
  hasRequirements?: boolean;
}

export interface LaunchConfiguration {
  name: string;
  type: string;
  request: 'launch' | 'attach';
  args?: string[];
  outFiles?: string[];
  command?: string;
  serverReadyAction?: {
    pattern: string;
    uriFormat: string;
    action: string;
  };
  url?: string;
  webRoot?: string;
  program?: string;
  console?: string;
  skipFiles?: string[];
}

export interface LaunchConfigFile {
  version: string;
  configurations: LaunchConfiguration[];
}

export interface WriteLaunchConfigResult {
  written: boolean;
  alreadyExists: boolean;
  filePath: string;
}

interface ParsedPackageJson {
  engines?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/**
 * Purely detects the primary project stack from manifest contents/presence.
 */
export function detectStackFromFiles(input: StackDetectionInput): DetectedStack {
  if (typeof input.packageJsonContent === 'string' && input.packageJsonContent.trim().length > 0) {
    try {
      const pkg = JSON.parse(input.packageJsonContent) as ParsedPackageJson;
      if (pkg.engines && typeof pkg.engines.vscode === 'string') {
        return 'vscode-extension';
      }

      const allDeps: Record<string, string> = {
        ...(pkg.dependencies ?? {}),
        ...(pkg.devDependencies ?? {}),
      };
      if ('next' in allDeps) {
        return 'nextjs';
      }
      if ('vite' in allDeps) {
        return 'vite';
      }
      return 'nodejs';
    } catch {
      return 'nodejs';
    }
  }

  if (input.hasPyproject || input.hasRequirements) {
    return 'python';
  }

  return 'nodejs';
}

/**
 * Detects the workspace stack via the unified `stackRegistry` and `package.json` metadata.
 */
export async function detectWorkspaceStack(workspaceRoot: string): Promise<DetectedStack> {
  const [packageJsonContent, detected] = await Promise.all([
    readFileIfExists(path.join(workspaceRoot, 'package.json')),
    detectWorkspaceStacks(workspaceRoot),
  ]);

  if (packageJsonContent !== null) {
    return detectStackFromFiles({ packageJsonContent });
  }

  if (detected.all.some((stack) => stack.id === 'python')) {
    return 'python';
  }

  return 'nodejs';
}

/**
 * Builds a minimal, ready-to-use `.vscode/launch.json` structure for the given stack.
 */
export function buildLaunchConfigForStack(stack: DetectedStack): LaunchConfigFile {
  switch (stack) {
    case 'vscode-extension':
      return {
        version: '0.2.0',
        configurations: [
          {
            name: 'Run Extension',
            type: 'extensionHost',
            request: 'launch',
            args: ['--extensionDevelopmentPath=${workspaceFolder}'],
            outFiles: ['${workspaceFolder}/dist/**/*.js'],
          },
        ],
      };

    case 'nextjs':
      return {
        version: '0.2.0',
        configurations: [
          {
            name: 'Next.js: debug full stack',
            type: 'node-terminal',
            request: 'launch',
            command: 'npm run dev',
            serverReadyAction: {
              pattern: '- Local:.+(https?://.+)',
              uriFormat: '%s',
              action: 'debugWithChrome',
            },
          },
        ],
      };

    case 'vite':
      return {
        version: '0.2.0',
        configurations: [
          {
            name: 'Vite: debug in Chrome',
            type: 'chrome',
            request: 'launch',
            url: 'http://localhost:5173',
            webRoot: '${workspaceFolder}/src',
          },
        ],
      };

    case 'python':
      return {
        version: '0.2.0',
        configurations: [
          {
            name: 'Python: Current File',
            type: 'debugpy',
            request: 'launch',
            program: '${file}',
            console: 'integratedTerminal',
          },
        ],
      };

    case 'nodejs':
    default:
      return {
        version: '0.2.0',
        configurations: [
          {
            name: 'Node.js: Current File',
            type: 'node',
            request: 'launch',
            program: '${file}',
            skipFiles: ['<node_internals>/**'],
          },
        ],
      };
  }
}

/**
 * Checks whether `<workspaceRoot>/.vscode/launch.json` already exists.
 */
export async function hasLaunchConfig(workspaceRoot: string): Promise<boolean> {
  return fileExists(path.join(workspaceRoot, '.vscode', 'launch.json'));
}

/**
 * Writes `.vscode/launch.json` for the detected stack.
 * Refuses to overwrite an existing `launch.json` unless `overwrite` is explicitly true.
 */
export async function writeLaunchConfig(
  workspaceRoot: string,
  stack: DetectedStack,
  overwrite = false,
): Promise<WriteLaunchConfigResult> {
  const vscodeDir = path.join(workspaceRoot, '.vscode');
  const launchPath = path.join(vscodeDir, 'launch.json');

  const exists = await fileExists(launchPath);
  if (exists && !overwrite) {
    return {
      written: false,
      alreadyExists: true,
      filePath: launchPath,
    };
  }

  await mkdir(vscodeDir, { recursive: true });
  const config = buildLaunchConfigForStack(stack);
  await writeFile(launchPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');

  return {
    written: true,
    alreadyExists: exists,
    filePath: launchPath,
  };
}
