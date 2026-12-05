import { execFile } from 'node:child_process';
import { access, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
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

export interface InitRepositoryResult {
  success: boolean;
  createdGitignore: boolean;
  committed: boolean;
  errorMessage?: string;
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
  public async run(
    args: readonly string[],
    envOverrides?: Readonly<Record<string, string | undefined>>,
  ): Promise<GitCommandResult> {
    try {
      const { stdout, stderr } = await execFileAsync('git', [...args], {
        cwd: this.workspaceRoot,
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER_BYTES,
        env: envOverrides ? { ...process.env, ...envOverrides } : undefined,
      });
      return { ok: true, stdout, stderr };
    } catch (error: unknown) {
      const errObj = error as { stdout?: string; stderr?: string; message?: string };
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
    } catch {
      try {
        await writeFile(gitignorePath, DEFAULT_GITIGNORE_CONTENT, 'utf8');
        createdGitignore = true;
      } catch (writeError: unknown) {
        return {
          success: false,
          createdGitignore: false,
          committed: false,
          errorMessage: `Impossible de créer .gitignore : ${String(writeError)}`,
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
      await this.run(['checkout', '-b', 'main']);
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

    const statusResult = await this.run(['status', '--porcelain']);
    const hasFilesToCommit = statusResult.ok && statusResult.stdout.trim().length > 0;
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
   * Returns NUL-delimited `git diff HEAD --numstat -z` (or `git diff --numstat -z` when no HEAD exists yet).
   */
  public async getNumstatDiff(): Promise<string> {
    const hasHead = await this.hasCommits();
    const args = hasHead ? ['diff', 'HEAD', '--numstat', '-z'] : ['diff', '--numstat', '-z'];
    const result = await this.run(args);
    if (!result.ok) {
      throw new Error(result.stderr || result.errorMessage || 'git diff --numstat failed');
    }
    return result.stdout;
  }

  /**
   * Returns untracked, non-ignored file paths relative to `workspaceRoot`.
   */
  public async getUntrackedFiles(): Promise<string[]> {
    const result = await this.run(['ls-files', '--others', '--exclude-standard', '-z']);
    if (!result.ok) {
      throw new Error(result.stderr || result.errorMessage || 'git ls-files failed');
    }
    if (result.stdout.length === 0) {
      return [];
    }
    return result.stdout.split('\0').filter((entry) => entry.length > 0);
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
    const hasOrigin = await this.hasRemoteOrigin();
    if (!hasOrigin) {
      const addResult = await this.run(['remote', 'add', '--', 'origin', remoteUrl]);
      if (!addResult.ok) {
        return addResult;
      }
    }
    return this.run(['push', '-u', 'origin', '--', branch]);
  }

  /**
   * Returns modified/untracked file paths from `git status --porcelain=v1 -z -uall`.
   */
  public async getDirtyFiles(): Promise<string[]> {
    const result = await this.run(['status', '--porcelain=v1', '-z', '-uall']);
    if (!result.ok) {
      throw new Error(result.stderr || result.errorMessage || 'git status failed');
    }
    if (result.stdout.length === 0) {
      return [];
    }

    const tokens = result.stdout.split('\0');
    const files: string[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (!token || token.length <= 3) {
        continue;
      }
      const xy = token.slice(0, 2);
      files.push(token.slice(3));
      // Porcelain v1 -z emits two NUL-terminated paths for renames/copies: new\0old\0
      if (xy[0] === 'R' || xy[0] === 'C' || xy[1] === 'R' || xy[1] === 'C') {
        i += 1;
      }
    }
    return files;
  }

  /**
   * Creates an isolated commit object capturing the full working tree (tracked + untracked,
   * excluding ignored files) using a temporary `GIT_INDEX_FILE`.
   * Returns `null` when the working tree matches `HEAD^{tree}` cleanly.
   */
  public async createWorkingTreeSnapshotCommit(message: string): Promise<string | null> {
    const tempIndexPath = path.join(
      os.tmpdir(),
      `vibeguard-idx-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    );
    const env = { GIT_INDEX_FILE: tempIndexPath };

    try {
      const readTreeResult = await this.run(['read-tree', 'HEAD'], env);
      if (!readTreeResult.ok) {
        throw new Error(
          readTreeResult.stderr || readTreeResult.errorMessage || 'git read-tree failed',
        );
      }

      const addResult = await this.run(['add', '-A'], env);
      if (!addResult.ok) {
        throw new Error(addResult.stderr || addResult.errorMessage || 'git add -A failed');
      }

      const writeTreeResult = await this.run(['write-tree'], env);
      if (!writeTreeResult.ok) {
        throw new Error(
          writeTreeResult.stderr || writeTreeResult.errorMessage || 'git write-tree failed',
        );
      }
      const treeSha = writeTreeResult.stdout.trim();

      const headTreeResult = await this.run(['rev-parse', 'HEAD^{tree}']);
      if (!headTreeResult.ok) {
        throw new Error(
          headTreeResult.stderr ||
            headTreeResult.errorMessage ||
            'git rev-parse HEAD^{tree} failed',
        );
      }
      if (treeSha === headTreeResult.stdout.trim()) {
        return null;
      }

      const commitTreeResult = await this.run([
        'commit-tree',
        treeSha,
        '-p',
        'HEAD',
        '-m',
        message,
      ]);
      if (!commitTreeResult.ok) {
        throw new Error(
          commitTreeResult.stderr || commitTreeResult.errorMessage || 'git commit-tree failed',
        );
      }
      return commitTreeResult.stdout.trim();
    } finally {
      await rm(tempIndexPath, { force: true });
    }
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
