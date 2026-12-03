import { t } from '../i18n';
import type { SnapshotMeta } from '../types';
import { GitClient } from './gitClient';

const SNAPSHOT_REF_PREFIX = 'refs/vibeguard/snapshots';
const AUTO_SNAPSHOT_MESSAGE_PREFIX = 'vibeguard:auto:';

export interface RollbackResult {
  restored: boolean;
  backupSnapshot: SnapshotMeta | null;
  errorMessage?: string;
}

/**
 * Manages isolated VibeGuard snapshots under `refs/vibeguard/snapshots/`
 * without ever modifying `main` or `HEAD` commit history.
 */
export class SnapshotManager {
  private readonly git: GitClient;
  private inFlightSnapshot: Promise<SnapshotMeta | null> | null = null;

  public constructor(git: GitClient) {
    this.git = git;
  }

  /**
   * Creates an isolated snapshot of the current working tree using `git stash create`
   * and stores it under `refs/vibeguard/snapshots/<timestamp>`.
   * Serializes concurrent calls and returns `null` if the repository has no commits or is clean.
   */
  public async createSnapshot(label = 'manual'): Promise<SnapshotMeta | null> {
    if (this.inFlightSnapshot) {
      return this.inFlightSnapshot;
    }

    const task = this.createSnapshotInternal(label).finally(() => {
      this.inFlightSnapshot = null;
    });
    this.inFlightSnapshot = task;
    return task;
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
    const now = Date.now();
    const message = `vibeguard:${label}:${new Date(now).toISOString()}`;

    const stashResult = await this.git.run(['stash', 'create', message]);
    if (!stashResult.ok) {
      return null;
    }

    const sha = stashResult.stdout.trim();
    if (sha.length === 0) {
      // Working tree has no tracked changes to stash
      return null;
    }

    const id = `${now}-${sha.slice(0, 7)}`;
    const ref = `${SNAPSHOT_REF_PREFIX}/${id}`;
    const updateRefResult = await this.git.run(['update-ref', ref, sha]);
    if (!updateRefResult.ok) {
      return null;
    }

    return {
      id,
      ref,
      message,
      createdAt: now,
      filesCount: dirtyFiles.length,
    };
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
      if (!ref.startsWith(SNAPSHOT_REF_PREFIX)) {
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
      snap.message.includes(AUTO_SNAPSHOT_MESSAGE_PREFIX),
    );

    if (autoSnapshots.length <= keepCount) {
      return 0;
    }

    let removed = 0;
    for (const stale of autoSnapshots.slice(keepCount)) {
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
    const diffResult = await this.git.run(['diff', '--name-only', ref]);
    const files = new Set<string>();

    if (diffResult.ok && diffResult.stdout.trim().length > 0) {
      for (const line of diffResult.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed.length > 0) {
          files.add(trimmed);
        }
      }
    }

    const dirtyFiles = await this.git.getDirtyFiles();
    for (const file of dirtyFiles) {
      files.add(file);
    }

    return Array.from(files).sort();
  }

  /**
   * Restores tracked files to the state captured in `ref`.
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

    const backupSnapshot = await this.createSnapshot('pre-rollback-backup');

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

    return {
      restored: true,
      backupSnapshot,
    };
  }
}
