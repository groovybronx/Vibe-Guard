import { execFile } from 'node:child_process';
import { access, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import type { LefthookStackCommand, StackProfile } from '../stacks/stackRegistry';

const execFileAsync = promisify(execFile);

export interface ExternalToolsStatus {
  lefthook: boolean;
  gitleaks: boolean;
  gh: boolean;
  installCommands: {
    lefthook: string;
    gitleaks: string;
    gh: string;
  };
}

export interface WriteLefthookResult {
  written: boolean;
  alreadyExists: boolean;
  filePath: string;
}

export interface InstallLefthookResult {
  installed: boolean;
  errorMessage?: string;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function defaultExecCheck(command: string, args: readonly string[]): Promise<boolean> {
  try {
    await execFileAsync(command, [...args], { timeout: 3_000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns OS-appropriate installation commands for `lefthook` and `gitleaks`.
 */
export function getInstallHintsForPlatform(platform: NodeJS.Platform = process.platform): {
  lefthook: string;
  gitleaks: string;
  gh: string;
} {
  if (platform === 'darwin') {
    return {
      lefthook: 'brew install lefthook',
      gitleaks: 'brew install gitleaks',
      gh: 'brew install gh',
    };
  }
  if (platform === 'win32') {
    return {
      lefthook: 'winget install evilmartians.lefthook',
      gitleaks: 'winget install gitleaks.gitleaks',
      gh: 'winget install GitHub.cli',
    };
  }
  return {
    lefthook: 'go install github.com/evilmartians/lefthook@latest',
    gitleaks: 'https://github.com/gitleaks/gitleaks#installing',
    gh: 'https://cli.github.com/',
  };
}

/**
 * Detects whether external standard binaries (`lefthook`, `gitleaks`, `gh`) are available in PATH.
 */
export async function detectExternalTools(options?: {
  execCheck?: (cmd: string, args: readonly string[]) => Promise<boolean>;
  platform?: NodeJS.Platform;
}): Promise<ExternalToolsStatus> {
  const check = options?.execCheck ?? defaultExecCheck;
  const [lefthook, gitleaks, gh] = await Promise.all([
    check('lefthook', ['version']),
    check('gitleaks', ['version']),
    check('gh', ['--version']),
  ]);

  return {
    lefthook,
    gitleaks,
    gh,
    installCommands: getInstallHintsForPlatform(options?.platform),
  };
}

function wrapCommandWithBinaryGuard(cmd: LefthookStackCommand): string {
  const isPathBinary = cmd.requiredBinary.startsWith('./') || cmd.requiredBinary.startsWith('/');
  const checkExpr = isPathBinary
    ? `[ -x ${cmd.requiredBinary} ]`
    : `command -v ${cmd.requiredBinary} >/dev/null 2>&1`;

  // If the binary is missing, log a friendly reminder instead of breaking `git commit`.
  return `sh -c 'if ${checkExpr}; then ${cmd.runCommand.replace(/'/g, "'\\''")}; else echo "[VibeGuard] ${cmd.requiredBinary} not found — skipping ${cmd.id}. Install: ${cmd.installHint}"; fi'`;
}

/**
 * Generates a polyglot `lefthook.yml` combining:
 * - Gitleaks staged secret protection (with graceful degradation if not installed)
 * - Stack-native linters & formatters on staged files
 * - Zero-dependency Conventional Commits validation on `commit-msg`
 */
export function buildLefthookConfig(stacks: readonly StackProfile[]): string {
  const seenIds = new Set<string>();
  const stackCommands: LefthookStackCommand[] = [];
  for (const stack of stacks) {
    for (const cmd of stack.lefthookCommands) {
      if (!seenIds.has(cmd.id)) {
        seenIds.add(cmd.id);
        stackCommands.push(cmd);
      }
    }
  }

  const lines: string[] = [
    '# Managed by VibeGuard — polyglot Git hooks (https://lefthook.dev)',
    'pre-commit:',
    '  parallel: true',
    '  commands:',
    '    gitleaks:',
    '      run: >-',
    "        sh -c 'if command -v gitleaks >/dev/null 2>&1; then",
    '        gitleaks protect --staged --redact;',
    '        else echo "[VibeGuard] gitleaks not installed — skipping staged secret scan (https://github.com/gitleaks/gitleaks)"; fi\'',
  ];

  for (const cmd of stackCommands) {
    lines.push(`    ${cmd.id}:`);
    lines.push(`      glob: "${cmd.glob}"`);
    if (cmd.stageFixed) {
      lines.push('      stage_fixed: true');
    }
    lines.push(`      run: "${wrapCommandWithBinaryGuard(cmd).replace(/"/g, '\\"')}"`);
  }

  lines.push(
    '',
    'commit-msg:',
    '  commands:',
    '    conventional-commits:',
    '      run: >-',
    '        sh -c \'MSG_FILE="$1";',
    '        FIRST_LINE=$(head -n1 "$MSG_FILE");',
    '        if echo "$FIRST_LINE" | grep -qE "^(Merge |Revert |(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\\([a-zA-Z0-9._/-]+\\))?!?: .+)"; then',
    '          exit 0;',
    '        fi;',
    '        echo "[VibeGuard] Commit message must follow Conventional Commits (e.g. feat: add login, fix(api): handle timeout).";',
    "        exit 1' -- {1}",
    '',
  );

  return lines.join('\n');
}

/**
 * Checks whether `lefthook.yml` or `.lefthook.yml` exists at `workspaceRoot`.
 */
export async function hasLefthookConfig(workspaceRoot: string): Promise<boolean> {
  const [yml, dotYml] = await Promise.all([
    fileExists(path.join(workspaceRoot, 'lefthook.yml')),
    fileExists(path.join(workspaceRoot, '.lefthook.yml')),
  ]);
  return yml || dotYml;
}

/**
 * Writes `lefthook.yml` at `workspaceRoot`. Refuses to overwrite unless `overwrite` is true.
 */
export async function writeLefthookConfig(
  workspaceRoot: string,
  stacks: readonly StackProfile[],
  overwrite = false,
): Promise<WriteLefthookResult> {
  const filePath = path.join(workspaceRoot, 'lefthook.yml');
  const exists = await hasLefthookConfig(workspaceRoot);

  if (exists && !overwrite) {
    return { written: false, alreadyExists: true, filePath };
  }

  await writeFile(filePath, buildLefthookConfig(stacks), 'utf8');
  return { written: true, alreadyExists: exists, filePath };
}

/**
 * Runs `lefthook install` in `workspaceRoot` without throwing on failure.
 */
export async function installLefthookHooks(workspaceRoot: string): Promise<InstallLefthookResult> {
  try {
    await execFileAsync('lefthook', ['install'], {
      cwd: workspaceRoot,
      timeout: 15_000,
    });
    return { installed: true };
  } catch (error: unknown) {
    return {
      installed: false,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }
}
