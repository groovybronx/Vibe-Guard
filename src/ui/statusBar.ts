import * as vscode from 'vscode';
import type { BlastRadiusReport } from '../types';

/**
 * Manages VibeGuard status bar items: Blast Radius indicator + quick Snapshot / Rollback buttons.
 */
export class StatusBarController implements vscode.Disposable {
  private readonly blastItem: vscode.StatusBarItem;
  private readonly snapshotItem: vscode.StatusBarItem;
  private readonly rollbackItem: vscode.StatusBarItem;

  public constructor() {
    this.blastItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.snapshotItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
    this.rollbackItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 98);

    this.snapshotItem.text = '$(shield) Snapshot';
    this.snapshotItem.tooltip = 'VibeGuard : Créer un snapshot Git isolé';
    this.snapshotItem.command = 'vibeguard.createSnapshot';

    this.rollbackItem.text = '$(discard) Rollback';
    this.rollbackItem.tooltip = 'VibeGuard : Restaurer un snapshot précédent';
    this.rollbackItem.command = 'vibeguard.rollbackSnapshot';
  }

  /**
   * Updates the status bar when the workspace is not yet a Git repository.
   */
  public showUninitialized(): void {
    this.blastItem.text = '$(repo-create) VibeGuard : Init Git';
    this.blastItem.tooltip =
      'Aucun dépôt Git détecté. Cliquez pour initialiser Git et activer les snapshots.';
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
    const { level, changedFiles, addedLines, deletedLines, sensitiveFilesTouched } = report;

    if (level === 'critical') {
      this.blastItem.text = `$(flame) VibeGuard : CRITIQUE (${changedFiles}f / -${deletedLines}l)`;
      this.blastItem.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
    } else if (level === 'warning') {
      this.blastItem.text = `$(warning) VibeGuard : ${changedFiles}f / -${deletedLines}l`;
      this.blastItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    } else {
      this.blastItem.text = `$(shield) VibeGuard : OK (${changedFiles}f)`;
      this.blastItem.backgroundColor = undefined;
    }

    const lines = [
      `Blast Radius : ${level.toUpperCase()}`,
      `Fichiers modifiés : ${changedFiles}`,
      `Lignes : +${addedLines} / -${deletedLines}`,
    ];
    if (sensitiveFilesTouched.length > 0) {
      lines.push(`Fichiers sensibles touchés : ${sensitiveFilesTouched.join(', ')}`);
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
