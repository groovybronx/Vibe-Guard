import { mkdtemp, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { t } from '../i18n';
import type { SnapshotMeta } from '../types';
import { GitClient, parseNullDelimitedPaths } from './gitClient';

const SNAPSHOT_REF_PREFIX = 'refs/vibeguard/snapshots';
const AUTO_SNAPSHOT_MESSAGE_PREFIX = 'vibeguard:auto:';
const SNAPSHOT_REF_PATTERN = /^refs\/vibeguard\/snapshots\/[A-Za-z0-9._-]+$/;

export interface RollbackResult {
  restored: boolean;
  backupSnapshot: SnapshotMeta | null;
  errorMessage?: string;
}

/**
 * Validates that a Git ref strictly targets an isolated VibeGuard snapshot ref.
 */
export function isValidSnapshotRef(ref: string): boolean {
  return SNAPSHOT_REF_PATTERN.test(ref) && !ref.includes('..');
}

/**
 * Manages isolated VibeGuard snapshots under `refs/vibeguard/snapshots/`
 * without ever modifying `main`, `HEAD`, or `.git/index`.
 */
export class SnapshotManager {
  private readonly git: GitClient;
  private snapshotQueue: Promise<void> = Promise.resolve();
  private lastTimestampMs = 0;

  public constructor(git: GitClient) {
    this.git = git;
  }

  /**
   * Creates an isolated snapshot of the current working tree (including tracked edits,
   * deletions, and untracked non-ignored files) using a temporary `GIT_INDEX_FILE`
   * and stores it under `refs/vibeguard/snapshots/<timestamp>-<sha7>`.
   *
   * Serializes concurrent calls in a queue so distinct labels (`auto`, `manual`,
   * `pre-rollback-backup`) are never overwritten or coalesced into one another.
   * Returns `null` if the repository is uninitialized, has no commits, or is clean.
   */
  public async createSnapshot(label = 'manual'): Promise<SnapshotMeta | null> {
    let releaseCurrent: () => void = () => {};
    const waitForPrevious = this.snapshotQueue;
    this.snapshotQueue = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });

    await waitForPrevious;
    try {
      return await this.createSnapshotInternal(label);
    } finally {
      releaseCurrent();
    }
  }

  private nextMonotonicTimestamp(): number {
    const now = Date.now();
    this.lastTimestampMs = now > this.lastTimestampMs ? now : this.lastTimestampMs + 1;
    return this.lastTimestampMs;
  }

  private async createSnapshotInternal(label: string): Promise<SnapshotMeta | null> {
    const isRepo = await this.git.isRepository();
    if (!isRepo) {
      return null;
    }

    const hasCommits = await this.git.hasCommits();
    if (!hasCommits) {
      return null;
    }

    const dirtyFiles = await this.git.getDirtyFiles();
    if (dirtyFiles.length === 0) {
      return null;
    }

    const [headResult, headTreeResult] = await Promise.all([
      this.git.run(['rev-parse', 'HEAD']),
      this.git.run(['rev-parse', 'HEAD^{tree}']),
    ]);
    if (!headResult.ok || !headTreeResult.ok) {
      throw new Error(
        `Failed to resolve HEAD before snapshot: ${headResult.stderr || headTreeResult.stderr || 'unknown git error'}`,
      );
    }

    const headSha = headResult.stdout.trim();
    const headTreeSha = headTreeResult.stdout.trim();
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'vibeguard-snap-index-'));
    const tempIndexPath = path.join(tempDir, 'index');
    const tempIndexEnv: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_INDEX_FILE: tempIndexPath,
    };

    try {
      const readTreeRes = await this.git.run(['read-tree', 'HEAD'], { env: tempIndexEnv });
      if (!readTreeRes.ok) {
        throw new Error(
          `git read-tree failed: ${readTreeRes.stderr || readTreeRes.errorMessage || 'unknown error'}`,
        );
      }

      const addRes = await this.git.run(['add', '-A'], { env: tempIndexEnv });
      if (!addRes.ok) {
        throw new Error(
          `git add -A failed: ${addRes.stderr || addRes.errorMessage || 'unknown error'}`,
        );
      }

      const writeTreeRes = await this.git.run(['write-tree'], { env: tempIndexEnv });
      if (!writeTreeRes.ok) {
        throw new Error(
          `git write-tree failed: ${writeTreeRes.stderr || writeTreeRes.errorMessage || 'unknown error'}`,
        );
      }

      const treeSha = writeTreeRes.stdout.trim();
      if (treeSha.length === 0 || treeSha === headTreeSha) {
        return null;
      }

      const now = this.nextMonotonicTimestamp();
      const message = `vibeguard:${label}:${new Date(now).toISOString()}`;

      const commitArgs = [
        '-c',
        'commit.gpgsign=false',
        'commit-tree',
        treeSha,
        '-p',
        headSha,
        '-m',
        message,
      ];
      let commitRes = await this.git.run(commitArgs);
      if (!commitRes.ok) {
        // Fallback identity if the user has not configured global git user.name / user.email yet.
        const fallbackEnv: NodeJS.ProcessEnv = {
          ...process.env,
          GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME || 'VibeGuard',
          GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL || 'vibeguard@local',
          GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME || 'VibeGuard',
          GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL || 'vibeguard@local',
        };
        commitRes = await this.git.run(commitArgs, { env: fallbackEnv });
      }
      if (!commitRes.ok) {
        throw new Error(
          `git commit-tree failed: ${commitRes.stderr || commitRes.errorMessage || 'unknown error'}`,
        );
      }

      const commitSha = commitRes.stdout.trim();
      if (commitSha.length === 0) {
        throw new Error('git commit-tree returned an empty commit SHA.');
      }

      const id = `${now}-${commitSha.slice(0, 7)}`;
      const ref = `${SNAPSHOT_REF_PREFIX}/${id}`;
      const updateRefResult = await this.git.run(['update-ref', ref, commitSha]);
      if (!updateRefResult.ok) {
        throw new Error(
          `git update-ref failed: ${updateRefResult.stderr || updateRefResult.errorMessage || 'unknown error'}`,
        );
      }

      return {
        id,
        ref,
        message,
        createdAt: now,
        filesCount: dirtyFiles.length,
      };
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }

  /**
   * Lists existing VibeGuard snapshots ordered from newest to oldest.
   */
  public async listSnapshots(): Promise<SnapshotMeta[]> {
    const isRepo = await this.git.isRepository();
    if (!isRepo) {
      return [];
    }

    const result = await this.git.run([
      'for-each-ref',
      '--sort=-creatordate',
      '--format=%(refname)\t%(objectname)\t%(creatordate:unix)\t%(subject)',
      SNAPSHOT_REF_PREFIX,
    ]);

    if (!result.ok || result.stdout.trim().length === 0) {
      return [];
    }

    const snapshots: SnapshotMeta[] = [];
    for (const line of result.stdout.split(/\r?\n/)) {
      if (line.trim().length === 0) {
        continue;
      }
      const [ref = '', _sha = '', unixStr = '0', subject = ''] = line.split('\t');
      if (!ref.startsWith(`${SNAPSHOT_REF_PREFIX}/`)) {
        continue;
      }
      const id = ref.slice(SNAPSHOT_REF_PREFIX.length + 1);
      const unixSec = Number.parseInt(unixStr, 10);
      snapshots.push({
        id,
        ref,
        message: subject,
        createdAt: Number.isNaN(unixSec) ? 0 : unixSec * 1000,
        filesCount: 0,
      });
    }

    // Sort newest first, breaking 1-second Git creatordate ties using the ms-prefixed snapshot id.
    snapshots.sort((a, b) => {
      if (b.createdAt !== a.createdAt) {
        return b.createdAt - a.createdAt;
      }
      return b.id.localeCompare(a.id);
    });

    return snapshots;
  }

  /**
   * Prunes oldest automatic snapshots (`vibeguard:auto:*`) beyond `maxRetained`,
   * preserving all manual and pre-rollback backup snapshots.
   */
  public async pruneAutoSnapshots(maxRetained: number): Promise<number> {
    const keepCount = Math.max(0, maxRetained);
    const snapshots = await this.listSnapshots();
    const autoSnapshots = snapshots.filter((snap) =>
      snap.message.startsWith(AUTO_SNAPSHOT_MESSAGE_PREFIX),
    );

    if (autoSnapshots.length <= keepCount) {
      return 0;
    }

    let removed = 0;
    for (const stale of autoSnapshots.slice(keepCount)) {
      if (!isValidSnapshotRef(stale.ref)) {
        continue;
      }
      const delResult = await this.git.run(['update-ref', '-d', stale.ref]);
      if (delResult.ok) {
        removed += 1;
      }
    }
    return removed;
  }

  /**
   * Returns the list of files that differ between the current working tree and the target snapshot.
   */
  public async getImpactedFiles(ref: string): Promise<string[]> {
    if (!isValidSnapshotRef(ref)) {
      return [];
    }

    const diffResult = await this.git.run(['diff', '--name-only', '-z', ref]);
    const files = new Set<string>();

    if (diffResult.ok && diffResult.stdout.length > 0) {
      for (const filePath of parseNullDelimitedPaths(diffResult.stdout)) {
        files.add(filePath);
      }
    }

    const dirtyFiles = await this.git.getDirtyFiles();
    for (const file of dirtyFiles) {
      files.add(file);
    }

    return Array.from(files).sort();
  }

  /**
   * Restores files to the state captured in `ref` and resets `.git/index` strictly
   * for the current workspace pathspec (`.`) so restored changes remain unstaged
   * without touching staged changes in sibling directories of a monorepo.
   * Untracked files created after `ref` are intentionally preserved on disk.
   * Always creates a safety backup snapshot first so no work is permanently lost.
   */
  public async rollbackToSnapshot(ref: string): Promise<RollbackResult> {
    const isRepo = await this.git.isRepository();
    if (!isRepo) {
      return {
        restored: false,
        backupSnapshot: null,
        errorMessage: t('snapshot.error.notRepo'),
      };
    }

    if (!isValidSnapshotRef(ref)) {
      return {
        restored: false,
        backupSnapshot: null,
        errorMessage: t('snapshot.error.rollbackFailed'),
      };
    }

    let backupSnapshot: SnapshotMeta | null = null;
    try {
      backupSnapshot = await this.createSnapshot('pre-rollback-backup');
    } catch (error) {
      return {
        restored: false,
        backupSnapshot: null,
        errorMessage: error instanceof Error ? error.message : String(error),
      };
    }

    const checkoutResult = await this.git.run(['checkout', ref, '--', '.']);
    if (!checkoutResult.ok) {
      return {
        restored: false,
        backupSnapshot,
        errorMessage:
          checkoutResult.stderr ||
          checkoutResult.errorMessage ||
          t('snapshot.error.rollbackFailed'),
      };
    }

    const resetResult = await this.git.run(['reset', '--quiet', '--', '.']);
    if (!resetResult.ok) {
      return {
        restored: false,
        backupSnapshot,
        errorMessage:
          resetResult.stderr || resetResult.errorMessage || t('snapshot.error.rollbackFailed'),
      };
    }

    return {
      restored: true,
      backupSnapshot,
    };
  }
}
