import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import type { BlastRadiusReport } from '../../core/types';

/**
 * Manages VibeGuard status bar items: Blast Radius indicator + quick Snapshot / Rollback buttons.
 */
export class StatusBarController implements vscode.Disposable {
  private readonly blastItem: vscode.StatusBarItem;
  private readonly snapshotItem: vscode.StatusBarItem;
  private readonly rollbackItem: vscode.StatusBarItem;
  private lastReport: BlastRadiusReport | null = null;
  private isInitialized = false;

  public constructor() {
    this.blastItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.snapshotItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
    this.rollbackItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 98);

    this.snapshotItem.command = 'vibeguard.createSnapshot';
    this.rollbackItem.command = 'vibeguard.rollbackSnapshot';
    this.applyStaticButtonLabels();
  }

  private applyStaticButtonLabels(): void {
    this.snapshotItem.text = t('statusBar.snapshot.text');
    this.snapshotItem.tooltip = t('statusBar.snapshot.tooltip');
    this.rollbackItem.text = t('statusBar.rollback.text');
    this.rollbackItem.tooltip = t('statusBar.rollback.tooltip');
  }

  /**
   * Re-renders all status bar labels using the currently active locale.
   */
  public refreshLabels(): void {
    this.applyStaticButtonLabels();
    if (!this.isInitialized) {
      this.showUninitialized();
    } else if (this.lastReport) {
      this.updateBlastRadius(this.lastReport);
    }
  }

  /**
   * Updates the status bar when the workspace is not yet a Git repository.
   */
  public showUninitialized(): void {
    this.isInitialized = false;
    this.lastReport = null;

    this.blastItem.text = t('statusBar.init.text');
    this.blastItem.tooltip = t('statusBar.init.tooltip');
    this.blastItem.command = 'vibeguard.initGit';
    this.blastItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    this.blastItem.show();

    this.snapshotItem.hide();
    this.rollbackItem.hide();
  }

  /**
   * Updates the Blast Radius indicator and shows quick Snapshot / Rollback actions.
   */
  public updateBlastRadius(report: BlastRadiusReport): void {
    this.isInitialized = true;
    this.lastReport = report;
    this.applyStaticButtonLabels();

    const { level, changedFiles, addedLines, deletedLines, sensitiveFilesTouched } = report;

    if (level === 'critical') {
      this.blastItem.text = t('statusBar.blast.critical', {
        files: changedFiles,
        deleted: deletedLines,
      });
      this.blastItem.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
    } else if (level === 'warning') {
      this.blastItem.text = t('statusBar.blast.warning', {
        files: changedFiles,
        deleted: deletedLines,
      });
      this.blastItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    } else {
      this.blastItem.text = t('statusBar.blast.safe', { files: changedFiles });
      this.blastItem.backgroundColor = undefined;
    }

    const lines = [
      t('statusBar.blast.tooltipLevel', { level: level.toUpperCase() }),
      t('statusBar.blast.tooltipFiles', { files: changedFiles }),
      t('statusBar.blast.tooltipLines', { added: addedLines, deleted: deletedLines }),
    ];
    if (sensitiveFilesTouched.length > 0) {
      lines.push(
        t('statusBar.blast.tooltipSensitive', { files: sensitiveFilesTouched.join(', ') }),
      );
    }

    this.blastItem.tooltip = lines.join('\n');
    this.blastItem.command = 'vibeguard.createSnapshot';
    this.blastItem.show();

    this.snapshotItem.show();
    this.rollbackItem.show();
  }

  public dispose(): void {
    this.blastItem.dispose();
    this.snapshotItem.dispose();
    this.rollbackItem.dispose();
  }
}
