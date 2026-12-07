import { readdir } from 'node:fs/promises';
import type { ReleaseType } from '../types';

export type StackId =
  'node' | 'python' | 'go' | 'rust' | 'php' | 'dart' | 'dotnet' | 'java' | 'generic';

export interface LefthookStackCommand {
  id: string;
  glob: string;
  requiredBinary: string;
  runCommand: string;
  installHint: string;
  stageFixed?: boolean;
}

export interface StackProfile {
  id: StackId;
  displayName: string;
  githubGitignoreTemplate: string | null;
  fallbackGitignoreEntries: readonly string[];
  dependabotEcosystem: string | null;
  releasePleaseType: ReleaseType;
  vscodeExtensions: readonly string[];
  lefthookCommands: readonly LefthookStackCommand[];
}

export interface DetectedWorkspaceStacks {
  primary: StackProfile;
  all: StackProfile[];
  isPolyglot: boolean;
}

export const STACK_PROFILES: Record<StackId, StackProfile> = {
  node: {
    id: 'node',
    displayName: 'Node.js / TypeScript',
    githubGitignoreTemplate: 'Node',
    fallbackGitignoreEntries: ['node_modules/', 'dist/', '.next/', 'coverage/', '*.log'],
    dependabotEcosystem: 'npm',
    releasePleaseType: 'node',
    vscodeExtensions: ['esbenp.prettier-vscode', 'dbaeumer.vscode-eslint'],
    lefthookCommands: [
      {
        id: 'node-eslint',
        glob: '*.{js,jsx,ts,tsx}',
        requiredBinary: './node_modules/.bin/eslint',
        runCommand: './node_modules/.bin/eslint --fix "$@"',
        installHint: 'npm install -D eslint',
        stageFixed: true,
      },
      {
        id: 'node-prettier',
        glob: '*.{js,jsx,ts,tsx,json,css,md}',
        requiredBinary: './node_modules/.bin/prettier',
        runCommand: './node_modules/.bin/prettier --write "$@"',
        installHint: 'npm install -D prettier',
        stageFixed: true,
      },
    ],
  },
  python: {
    id: 'python',
    displayName: 'Python',
    githubGitignoreTemplate: 'Python',
    fallbackGitignoreEntries: [
      '__pycache__/',
      '*.py[cod]',
      '.venv/',
      'venv/',
      '.pytest_cache/',
      '.ruff_cache/',
    ],
    dependabotEcosystem: 'pip',
    releasePleaseType: 'python',
    vscodeExtensions: ['charliermarsh.ruff', 'ms-python.python'],
    lefthookCommands: [
      {
        id: 'python-ruff-check',
        glob: '*.py',
        requiredBinary: 'ruff',
        runCommand: 'ruff check --fix "$@"',
        installHint: 'pip install ruff',
        stageFixed: true,
      },
      {
        id: 'python-ruff-format',
        glob: '*.py',
        requiredBinary: 'ruff',
        runCommand: 'ruff format "$@"',
        installHint: 'pip install ruff',
        stageFixed: true,
      },
    ],
  },
  go: {
    id: 'go',
    displayName: 'Go',
    githubGitignoreTemplate: 'Go',
    fallbackGitignoreEntries: ['bin/', '*.exe', '*.test', '*.out', 'coverage.out'],
    dependabotEcosystem: 'gomod',
    releasePleaseType: 'go',
    vscodeExtensions: ['golang.go'],
    lefthookCommands: [
      {
        id: 'go-fmt',
        glob: '*.go',
        requiredBinary: 'gofmt',
        runCommand: 'gofmt -w "$@"',
        installHint: 'Install Go toolchain (https://go.dev/dl/)',
        stageFixed: true,
      },
    ],
  },
  rust: {
    id: 'rust',
    displayName: 'Rust',
    githubGitignoreTemplate: 'Rust',
    fallbackGitignoreEntries: ['target/', '**/*.rs.bk'],
    dependabotEcosystem: 'cargo',
    releasePleaseType: 'rust',
    vscodeExtensions: ['rust-lang.rust-analyzer'],
    lefthookCommands: [
      {
        id: 'rust-fmt',
        glob: '*.rs',
        requiredBinary: 'rustfmt',
        runCommand: 'rustfmt "$@"',
        installHint: 'rustup component add rustfmt',
        stageFixed: true,
      },
    ],
  },
  php: {
    id: 'php',
    displayName: 'PHP',
    githubGitignoreTemplate: 'Composer',
    fallbackGitignoreEntries: ['vendor/', '.phpunit.result.cache'],
    dependabotEcosystem: 'composer',
    releasePleaseType: 'php',
    vscodeExtensions: ['bmewburn.vscode-intelephense-client'],
    lefthookCommands: [
      {
        id: 'php-pint',
        glob: '*.php',
        requiredBinary: './vendor/bin/pint',
        runCommand: './vendor/bin/pint "$@"',
        installHint: 'composer require --dev laravel/pint',
        stageFixed: true,
      },
    ],
  },
  dart: {
    id: 'dart',
    displayName: 'Dart / Flutter',
    githubGitignoreTemplate: 'Dart',
    fallbackGitignoreEntries: ['.dart_tool/', '.packages', 'build/'],
    dependabotEcosystem: 'pub',
    releasePleaseType: 'dart',
    vscodeExtensions: ['Dart-Code.dart-code', 'Dart-Code.flutter'],
    lefthookCommands: [
      {
        id: 'dart-format',
        glob: '*.dart',
        requiredBinary: 'dart',
        runCommand: 'dart format "$@"',
        installHint: 'Install Dart / Flutter SDK',
        stageFixed: true,
      },
    ],
  },
  dotnet: {
    id: 'dotnet',
    displayName: '.NET / C#',
    githubGitignoreTemplate: 'VisualStudio',
    fallbackGitignoreEntries: ['bin/', 'obj/', '*.user'],
    dependabotEcosystem: 'nuget',
    releasePleaseType: 'simple',
    vscodeExtensions: ['ms-dotnettools.csdevkit'],
    lefthookCommands: [
      {
        id: 'dotnet-format',
        glob: '*.cs',
        requiredBinary: 'dotnet',
        runCommand: 'dotnet format --include "$@"',
        installHint: 'Install .NET SDK',
        stageFixed: true,
      },
    ],
  },
  java: {
    id: 'java',
    displayName: 'Java / Kotlin',
    githubGitignoreTemplate: 'Java',
    fallbackGitignoreEntries: ['target/', 'build/', '.gradle/', '*.class', '*.jar'],
    dependabotEcosystem: 'maven',
    releasePleaseType: 'simple',
    vscodeExtensions: ['redhat.java'],
    lefthookCommands: [],
  },
  generic: {
    id: 'generic',
    displayName: 'Generic',
    githubGitignoreTemplate: null,
    fallbackGitignoreEntries: ['.DS_Store', 'Thumbs.db', '*.log'],
    dependabotEcosystem: null,
    releasePleaseType: 'simple',
    vscodeExtensions: [],
    lefthookCommands: [],
  },
};

const PYTHON_MARKERS = new Set(['pyproject.toml', 'requirements.txt', 'setup.py', 'Pipfile']);
const JAVA_MARKERS = new Set(['pom.xml', 'build.gradle', 'build.gradle.kts']);

/**
 * Purely detects all matching project stacks from root directory entry names.
 * Falls back to `generic` when no language manifest is present.
 */
export function detectStacksFromEntries(rootEntries: readonly string[]): DetectedWorkspaceStacks {
  const entrySet = new Set(rootEntries);
  const detected: StackProfile[] = [];

  if (entrySet.has('package.json')) {
    detected.push(STACK_PROFILES.node);
  }
  if (rootEntries.some((entry) => PYTHON_MARKERS.has(entry))) {
    detected.push(STACK_PROFILES.python);
  }
  if (entrySet.has('go.mod')) {
    detected.push(STACK_PROFILES.go);
  }
  if (entrySet.has('Cargo.toml')) {
    detected.push(STACK_PROFILES.rust);
  }
  if (entrySet.has('composer.json')) {
    detected.push(STACK_PROFILES.php);
  }
  if (entrySet.has('pubspec.yaml')) {
    detected.push(STACK_PROFILES.dart);
  }
  if (
    rootEntries.some(
      (entry) => entry.endsWith('.csproj') || entry.endsWith('.sln') || entry.endsWith('.fsproj'),
    )
  ) {
    detected.push(STACK_PROFILES.dotnet);
  }
  if (rootEntries.some((entry) => JAVA_MARKERS.has(entry))) {
    detected.push(STACK_PROFILES.java);
  }

  if (detected.length === 0) {
    return {
      primary: STACK_PROFILES.generic,
      all: [STACK_PROFILES.generic],
      isPolyglot: false,
    };
  }

  return {
    primary: detected[0]!,
    all: detected,
    isPolyglot: detected.length > 1,
  };
}

/**
 * Detects workspace stacks by inspecting root entries at `workspaceRoot`.
 */
export async function detectWorkspaceStacks(
  workspaceRoot: string,
): Promise<DetectedWorkspaceStacks> {
  try {
    const entries = await readdir(workspaceRoot);
    return detectStacksFromEntries(entries);
  } catch (error: unknown) {
    const code =
      error !== null && typeof error === 'object' && 'code' in error
        ? (error as { code?: unknown }).code
        : undefined;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      console.warn(
        `[VibeGuard] Failed to inspect workspace stacks in "${workspaceRoot}": ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return {
      primary: STACK_PROFILES.generic,
      all: [STACK_PROFILES.generic],
      isPolyglot: false,
    };
  }
}
