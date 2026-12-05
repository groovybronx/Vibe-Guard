import { execFile } from 'node:child_process';
import { access, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const GIT_TIMEOUT_MS = 15_000;
const GIT_MAX_BUFFER_BYTES = 10 * 1024 * 1024;

export const DEFAULT_GITIGNORE_CONTENT = `# VibeGuard default .gitignore
.env*
node_modules/
dist/
.next/
.DS_Store
__pycache__/
`;

export interface GitCommandResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  errorMessage?: string;
}

export interface GitRunOptions {
  env?: NodeJS.ProcessEnv;
}

export interface InitRepositoryResult {
  success: boolean;
  createdGitignore: boolean;
  committed: boolean;
  errorMessage?: string;
}

interface ExecErrorLike {
  code?: string | number;
  stdout?: string;
  stderr?: string;
  message?: string;
}

function asExecError(
  error: Error | ExecErrorLike | string | number | boolean | null | undefined,
): ExecErrorLike {
  if (error !== null && typeof error === 'object') {
    return error as ExecErrorLike;
  }
  return { message: String(error) };
}

function isEnoentError(
  error: Error | ExecErrorLike | string | number | boolean | null | undefined,
): boolean {
  return asExecError(error).code === 'ENOENT';
}

/**
 * Parses `git status --porcelain=v1 -z` output into workspace-relative file paths.
 * Preserves spaces, quotes, and non-ASCII characters verbatim and handles renames/copies.
 */
export function parsePorcelainStatusZ(output: string): string[] {
  if (output.length === 0) {
    return [];
  }

  const tokens = output.split('\0');
  const files: string[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (!entry || entry.length <= 3) {
      continue;
    }
    const statusX = entry[0] ?? ' ';
    const statusY = entry[1] ?? ' ';
    const filePath = entry.slice(3);
    if (filePath.length > 0) {
      files.push(filePath);
    }
    // For renames (R) and copies (C), `-z` emits the original path as the next NUL-delimited token.
    if (statusX === 'R' || statusX === 'C' || statusY === 'R' || statusY === 'C') {
      i += 1;
    }
  }

  return files;
}

/**
 * Parses NUL-delimited path lists (`git ls-files -z`, `git diff --name-only -z`).
 */
export function parseNullDelimitedPaths(output: string): string[] {
  if (output.length === 0) {
    return [];
  }
  return output.split('\0').filter((entry) => entry.length > 0);
}

/**
 * Minimal, asynchronous Git CLI wrapper scoped to a workspace root.
 * Uses `execFile` without a shell to prevent command injection and never throws unhandled errors.
 */
export class GitClient {
  public readonly workspaceRoot: string;

  public constructor(workspaceRoot: string) {
    this.workspaceRoot = workspaceRoot;
  }

  /**
   * Executes a git subcommand safely and returns a structured result.
   */
  public async run(args: readonly string[], options?: GitRunOptions): Promise<GitCommandResult> {
    try {
      const { stdout, stderr } = await execFileAsync('git', [...args], {
        cwd: this.workspaceRoot,
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER_BYTES,
        env: options?.env ?? process.env,
      });
      return { ok: true, stdout, stderr };
    } catch (error) {
      const errObj = asExecError(error as Error);
      return {
        ok: false,
        stdout: typeof errObj.stdout === 'string' ? errObj.stdout : '',
        stderr: typeof errObj.stderr === 'string' ? errObj.stderr : '',
        errorMessage:
          typeof errObj.message === 'string' ? errObj.message : 'Unknown git execution error',
      };
    }
  }

  /**
   * Checks whether `workspaceRoot` is inside a Git working tree.
   */
  public async isRepository(): Promise<boolean> {
    const result = await this.run(['rev-parse', '--is-inside-work-tree']);
    return result.ok && result.stdout.trim() === 'true';
  }

  /**
   * Checks whether the repository has at least one commit on HEAD.
   */
  public async hasCommits(): Promise<boolean> {
    const result = await this.run(['rev-parse', '--verify', 'HEAD']);
    return result.ok;
  }

  /**
   * Initializes a Git repository on branch `main`, generates a secure `.gitignore` if missing,
   * and creates an initial commit so snapshots and Blast Radius work immediately.
   */
  public async initRepository(): Promise<InitRepositoryResult> {
    let createdGitignore = false;
    const gitignorePath = path.join(this.workspaceRoot, '.gitignore');

    try {
      await access(gitignorePath);
    } catch (accessError) {
      if (!isEnoentError(accessError as Error)) {
        return {
          success: false,
          createdGitignore: false,
          committed: false,
          errorMessage: `Unable to inspect .gitignore: ${asExecError(accessError as Error).message ?? String(accessError)}`,
        };
      }
      try {
        await writeFile(gitignorePath, DEFAULT_GITIGNORE_CONTENT, 'utf8');
        createdGitignore = true;
      } catch (writeError) {
        return {
          success: false,
          createdGitignore: false,
          committed: false,
          errorMessage: `Unable to create .gitignore: ${asExecError(writeError as Error).message ?? String(writeError)}`,
        };
      }
    }

    const initResult = await this.run(['init', '-b', 'main']);
    if (!initResult.ok) {
      // Fallback for older Git versions without `-b`
      const fallbackInit = await this.run(['init']);
      if (!fallbackInit.ok) {
        return {
          success: false,
          createdGitignore,
          committed: false,
          errorMessage: fallbackInit.stderr || fallbackInit.errorMessage || 'git init failed',
        };
      }
      const checkoutMain = await this.run(['checkout', '-b', 'main']);
      if (!checkoutMain.ok) {
        return {
          success: false,
          createdGitignore,
          committed: false,
          errorMessage:
            checkoutMain.stderr || checkoutMain.errorMessage || 'git checkout -b main failed',
        };
      }
    }

    const addResult = await this.run(['add', '-A']);
    if (!addResult.ok) {
      return {
        success: false,
        createdGitignore,
        committed: false,
        errorMessage: addResult.stderr || addResult.errorMessage || 'git add failed',
      };
    }

    const statusResult = await this.run(['status', '--porcelain=v1', '-z']);
    const hasFilesToCommit =
      statusResult.ok && parsePorcelainStatusZ(statusResult.stdout).length > 0;
    const commitArgs = hasFilesToCommit
      ? ['commit', '-m', 'chore: initial commit (VibeGuard)']
      : ['commit', '--allow-empty', '-m', 'chore: initial commit (VibeGuard)'];

    const commitResult = await this.run(commitArgs);
    if (!commitResult.ok) {
      return {
        success: false,
        createdGitignore,
        committed: false,
        errorMessage: commitResult.stderr || commitResult.errorMessage || 'git commit failed',
      };
    }

    return {
      success: true,
      createdGitignore,
      committed: true,
    };
  }

  /**
   * Returns `git diff HEAD --numstat -z` (or `git diff --numstat -z` when no HEAD exists yet).
   */
  public async getNumstatDiff(): Promise<string> {
    const hasHead = await this.hasCommits();
    const args = hasHead ? ['diff', 'HEAD', '--numstat', '-z'] : ['diff', '--numstat', '-z'];
    const result = await this.run(args);
    if (!result.ok) {
      process.stderr.write(
        `[VibeGuard Git] diff --numstat failed: ${result.stderr || result.errorMessage || 'unknown error'}\n`,
      );
      return '';
    }
    return result.stdout;
  }

  /**
   * Returns untracked, non-ignored file paths relative to `workspaceRoot`.
   */
  public async getUntrackedFiles(): Promise<string[]> {
    const result = await this.run(['ls-files', '--others', '--exclude-standard', '-z']);
    if (!result.ok) {
      process.stderr.write(
        `[VibeGuard Git] ls-files failed: ${result.stderr || result.errorMessage || 'unknown error'}\n`,
      );
      return [];
    }
    return parseNullDelimitedPaths(result.stdout);
  }

  /**
   * Checks whether `origin` remote is already configured.
   */
  public async hasRemoteOrigin(): Promise<boolean> {
    const result = await this.run(['remote', 'get-url', 'origin']);
    return result.ok && result.stdout.trim().length > 0;
  }

  /**
   * Returns the current branch name, or `null` when detached or not a Git repo.
   */
  public async getCurrentBranch(): Promise<string | null> {
    const result = await this.run(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (!result.ok) {
      return null;
    }
    const branch = result.stdout.trim();
    return branch.length > 0 && branch !== 'HEAD' ? branch : null;
  }

  /**
   * Returns the configured `origin` remote URL, or `null` if absent.
   */
  public async getRemoteOriginUrl(): Promise<string | null> {
    const result = await this.run(['remote', 'get-url', 'origin']);
    if (!result.ok) {
      return null;
    }
    const url = result.stdout.trim();
    return url.length > 0 ? url : null;
  }

  /**
   * Adds `origin` (if absent) and pushes the target branch with upstream tracking.
   */
  public async addRemoteAndPush(remoteUrl: string, branch = 'main'): Promise<GitCommandResult> {
    const trimmedUrl = remoteUrl.trim();
    const trimmedBranch = branch.trim();
    if (trimmedUrl.length === 0 || trimmedUrl.startsWith('-')) {
      return {
        ok: false,
        stdout: '',
        stderr: 'Invalid remote URL.',
        errorMessage: 'Invalid remote URL.',
      };
    }
    if (trimmedBranch.length === 0 || trimmedBranch.startsWith('-')) {
      return {
        ok: false,
        stdout: '',
        stderr: 'Invalid branch name.',
        errorMessage: 'Invalid branch name.',
      };
    }

    const hasOrigin = await this.hasRemoteOrigin();
    if (!hasOrigin) {
      const addResult = await this.run(['remote', 'add', '--', 'origin', trimmedUrl]);
      if (!addResult.ok) {
        return addResult;
      }
    }
    return this.run(['push', '-u', 'origin', '--', trimmedBranch]);
  }

  /**
   * Returns modified/untracked file paths from `git status --porcelain=v1 -uall -z`.
   */
  public async getDirtyFiles(): Promise<string[]> {
    const result = await this.run(['status', '--porcelain=v1', '-uall', '-z']);
    if (!result.ok) {
      process.stderr.write(
        `[VibeGuard Git] status failed: ${result.stderr || result.errorMessage || 'unknown error'}\n`,
      );
      return [];
    }
    return parsePorcelainStatusZ(result.stdout);
  }

  /**
   * Returns a bounded Git diff snippet for the working tree, or `git show --stat` for the latest
   * commit when the working tree is clean. Never throws on Git errors.
   */
  public async getRecentDiffSnippet(maxLines = 80): Promise<string> {
    if (maxLines <= 0) {
      return '';
    }
    const isRepo = await this.isRepository();
    if (!isRepo) {
      return '';
    }

    const hasHead = await this.hasCommits();
    const diffArgs = hasHead ? ['diff', 'HEAD', '--unified=3'] : ['diff', '--unified=3'];
    const diffResult = await this.run(diffArgs);
    const rawDiff = diffResult.ok ? diffResult.stdout.trim() : '';

    if (rawDiff.length > 0) {
      const lines = rawDiff.split(/\r?\n/);
      return lines.slice(0, maxLines).join('\n');
    }

    if (!hasHead) {
      return '';
    }

    const showResult = await this.run(['show', '--stat', '--oneline', '-n', '1', 'HEAD']);
    if (!showResult.ok || showResult.stdout.trim().length === 0) {
      return '';
    }
    return showResult.stdout.trim().split(/\r?\n/).slice(0, maxLines).join('\n');
  }
}

/**
 * Convenience helper to extract a bounded recent Git diff snippet from `cwd`.
 */
export async function getRecentDiffSnippet(cwd: string, maxLines = 80): Promise<string> {
  return new GitClient(cwd).getRecentDiffSnippet(maxLines);
}
