import * as vscode from 'vscode';
import { analyzeBlastRadius } from '../../core/git/blastRadius';
import type { GitClient } from '../../core/git/gitClient';
import type { SnapshotManager } from '../../core/git/snapshotManager';
import { t } from '../../core/i18n';
import type { BlastRadiusLevel, VibeGuardConfig } from '../../core/types';
import { shouldIgnoreUri } from '../context';
import type { StatusBarController } from '../ui/statusBar';

export interface BlastRadiusWatcherDependencies {
  readonly workspaceRoot: string;
  readonly outputChannel: vscode.OutputChannel;
  readonly gitClient: GitClient;
  readonly snapshotManager: SnapshotManager;
  readonly statusBar: StatusBarController;
  readonly getConfig: () => VibeGuardConfig;
  readonly refreshCockpitViews: () => void;
  readonly onUriDeleted: (uri: vscode.Uri) => void;
}

/**
 * Watches workspace file changes and computes Blast Radius + Auto-Snapshots
 * with a sequence counter and single-flight serialization to prevent stale UI updates
 * or duplicate notifications/snapshots from concurrent refreshes.
 */
export class BlastRadiusWatcherController implements vscode.Disposable {
  private readonly deps: BlastRadiusWatcherDependencies;
  private readonly notifiedSensitiveFiles = new Set<string>();
  private readonly disposables: vscode.Disposable[] = [];
  private blastDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  private lastNotifiedBlastLevel: BlastRadiusLevel = 'safe';
  private lastAutoSnapshotAt = 0;
  private wasWorkingTreeDirty = false;
  private refreshSequence = 0;
  private activeRefresh: Promise<void> | null = null;
  private pendingRerun = false;
  private disposed = false;

  public constructor(deps: BlastRadiusWatcherDependencies) {
    this.deps = deps;

    const watcher = vscode.workspace.createFileSystemWatcher('**/*');
    const onFileEvent = (uri: vscode.Uri): void => {
      if (!shouldIgnoreUri(uri, this.deps.workspaceRoot)) {
        this.scheduleRefresh();
      }
    };
    const onFileDeleted = (uri: vscode.Uri): void => {
      this.deps.onUriDeleted(uri);
      onFileEvent(uri);
    };

    this.disposables.push(
      watcher,
      watcher.onDidChange(onFileEvent),
      watcher.onDidCreate(onFileEvent),
      watcher.onDidDelete(onFileDeleted),
    );
  }

  public scheduleRefresh(): void {
    if (this.disposed) {
      return;
    }
    if (this.blastDebounceTimer) {
      clearTimeout(this.blastDebounceTimer);
    }
    const delay = Math.max(300, this.deps.getConfig().radarDebounceMs);
    this.blastDebounceTimer = setTimeout(() => {
      this.blastDebounceTimer = undefined;
      void this.refreshBlastRadius();
    }, delay);
  }

  public refreshBlastRadius(): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    if (this.activeRefresh) {
      this.pendingRerun = true;
      return this.activeRefresh;
    }

    const runLoop = async (): Promise<void> => {
      do {
        this.pendingRerun = false;
        const seq = ++this.refreshSequence;
        await this.executeRefreshPass(seq);
      } while (this.pendingRerun && !this.disposed);
    };

    this.activeRefresh = runLoop().finally(() => {
      this.activeRefresh = null;
    });

    return this.activeRefresh;
  }

  private async executeRefreshPass(seq: number): Promise<void> {
    try {
      const config = this.deps.getConfig();
      const isRepo = await this.deps.gitClient.isRepository();
      if (this.disposed || seq !== this.refreshSequence) {
        return;
      }

      if (!isRepo) {
        this.lastNotifiedBlastLevel = 'safe';
        this.wasWorkingTreeDirty = false;
        this.deps.statusBar.showUninitialized();
        this.deps.refreshCockpitViews();
        return;
      }

      const report = await analyzeBlastRadius(this.deps.gitClient, config);
      if (this.disposed || seq !== this.refreshSequence) {
        return;
      }

      this.deps.statusBar.updateBlastRadius(report);
      this.deps.refreshCockpitViews();

      if (config.autoSnapshot.enabled) {
        if (report.changedFiles === 0) {
          this.wasWorkingTreeDirty = false;
        } else {
          const now = Date.now();
          const isWarningOrCritical = report.level === 'warning' || report.level === 'critical';
          const cooldownElapsed = now - this.lastAutoSnapshotAt >= config.autoSnapshot.cooldownMs;
          const shouldAutoSnap =
            !this.wasWorkingTreeDirty || (isWarningOrCritical && cooldownElapsed);
          this.wasWorkingTreeDirty = true;

          if (shouldAutoSnap) {
            const autoSnap = await this.deps.snapshotManager.createSnapshot('auto');
            if (this.disposed) {
              return;
            }
            if (autoSnap) {
              this.lastAutoSnapshotAt = now;
              this.deps.outputChannel.appendLine(`Auto-snapshot created: ${autoSnap.ref}`);
              await this.deps.snapshotManager.pruneAutoSnapshots(config.autoSnapshot.maxRetained);
              this.deps.refreshCockpitViews();
            }
          }
        }
      }

      for (const prev of Array.from(this.notifiedSensitiveFiles)) {
        if (!report.sensitiveFilesTouched.includes(prev)) {
          this.notifiedSensitiveFiles.delete(prev);
        }
      }

      const newlyTouched = report.sensitiveFilesTouched.filter(
        (file) => !this.notifiedSensitiveFiles.has(file),
      );
      if (newlyTouched.length > 0) {
        for (const file of newlyTouched) {
          this.notifiedSensitiveFiles.add(file);
        }
        void this.promptBlastWarning(t('notify.sensitiveFile', { files: newlyTouched.join(', ') }));
      }

      if (report.level === 'critical' && this.lastNotifiedBlastLevel !== 'critical') {
        this.lastNotifiedBlastLevel = 'critical';
        void this.promptBlastWarning(
          t('notify.blastCritical', {
            files: report.changedFiles,
            deleted: report.deletedLines,
          }),
        );
      } else if (report.level !== 'critical') {
        this.lastNotifiedBlastLevel = report.level;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.deps.outputChannel.appendLine(`VibeGuard refresh error: ${message}`);
    }
  }

  private async promptBlastWarning(message: string): Promise<void> {
    const createBtn = t('notify.action.createSnapshot');
    const rollbackBtn = t('notify.action.rollback');
    const choice = await vscode.window.showWarningMessage(message, createBtn, rollbackBtn);
    if (choice === createBtn) {
      await vscode.commands.executeCommand('vibeguard.createSnapshot');
    } else if (choice === rollbackBtn) {
      await vscode.commands.executeCommand('vibeguard.rollbackSnapshot');
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.pendingRerun = false;
    if (this.blastDebounceTimer) {
      clearTimeout(this.blastDebounceTimer);
      this.blastDebounceTimer = undefined;
    }
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.disposables.length = 0;
  }
}
