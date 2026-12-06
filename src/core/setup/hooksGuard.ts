import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { fileExists } from '../fs/fsHelpers';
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

async function defaultExecCheck(command: string, args: readonly string[]): Promise<boolean> {
  try {
    await execFileAsync(command, [...args], { timeout: 3_000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Escapes a string for safe inclusion inside a YAML double-quoted scalar.
 * Escapes backslashes BEFORE quotes so sequences like `\'` remain valid YAML.
 */
export function escapeYamlDoubleQuoted(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

function sanitizeInlineMessage(value: string): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/['"`$\\]/g, '');
}

function escapePosixSingleQuoted(value: string): string {
  return value.replace(/'/g, "'\\''");
}

/**
 * Returns OS-appropriate installation commands for `lefthook`, `gitleaks`, and `gh`.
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

function sanitizeBinaryToken(value: string): string {
  return value.replace(/[^A-Za-z0-9._/-]/g, '');
}

function sanitizeCommandId(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, '');
}

function wrapCommandWithBinaryGuard(cmd: LefthookStackCommand): string {
  const safeBinary = sanitizeBinaryToken(cmd.requiredBinary);
  const safeId = sanitizeCommandId(cmd.id);
  const safeHint = sanitizeInlineMessage(cmd.installHint);
  const isPathBinary = safeBinary.startsWith('./') || safeBinary.startsWith('/');
  // Check both POSIX executable bit and `.cmd` shim for Windows Git Bash compatibility.
  const checkExpr = isPathBinary
    ? `[ -x "${safeBinary}" ] || [ -x "${safeBinary}.cmd" ]`
    : `command -v ${safeBinary} >/dev/null 2>&1`;

  const safeRunCommand = cmd.runCommand.replace(/\{staged_files\}/g, '"$@"');
  const body = `if ${checkExpr}; then ${safeRunCommand}; else echo "[VibeGuard] ${safeBinary} not found — skipping ${safeId}. Install: ${safeHint}"; fi`;
  return `sh -c '${escapePosixSingleQuoted(body)}' -- {staged_files}`;
}

/**
 * Generates a polyglot `lefthook.yml` combining:
 * - Gitleaks staged secret protection (with graceful degradation if not installed)
 * - Stack-native linters & formatters on staged files (POSIX & Windows Git Bash compatible)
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
    const safeId = sanitizeCommandId(cmd.id) || 'custom-hook';
    lines.push(`    ${safeId}:`);
    lines.push(`      glob: "${escapeYamlDoubleQuoted(cmd.glob)}"`);
    if (cmd.stageFixed) {
      lines.push('      stage_fixed: true');
    }
    lines.push(`      run: "${escapeYamlDoubleQuoted(wrapCommandWithBinaryGuard(cmd))}"`);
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
  } catch (error) {
    return {
      installed: false,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }
}
