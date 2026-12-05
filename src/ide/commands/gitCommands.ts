import * as vscode from 'vscode';
import { executeInitGit } from '../../core/cockpit/cockpitService';
import { getLocale, t } from '../../core/i18n';
import type { SnapshotMeta } from '../../core/types';
import type { IdeRuntimeContext } from '../context';

/**
 * Registers Git initialization and snapshot/rollback commands.
 */
export function registerGitCommands(ctx: IdeRuntimeContext): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand('vibeguard.initGit', async () => {
      const result = await executeInitGit(ctx.workspaceRoot);
      if (!result.success) {
        void vscode.window.showErrorMessage(
          t('notify.initGit.failed', { error: result.errorMessage ?? 'unknown error' }),
        );
        return;
      }
      const suffix = result.createdGitignore ? t('notify.initGit.gitignoreSuffix') : '';
      void vscode.window.showInformationMessage(t('notify.initGit.success', { suffix }));
      await ctx.refreshBlastRadius();
    }),

    vscode.commands.registerCommand('vibeguard.createSnapshot', async () => {
      const isRepo = await ctx.gitClient.isRepository();
      if (!isRepo) {
        void vscode.window.showWarningMessage(t('notify.snapshot.needGit'));
        return;
      }

      const snapshot = await ctx.snapshotManager.createSnapshot('manual');
      if (!snapshot) {
        void vscode.window.showInformationMessage(t('notify.snapshot.clean'));
        return;
      }

      ctx.outputChannel.appendLine(`Snapshot created: ${snapshot.ref}`);
      void vscode.window.showInformationMessage(
        t('notify.snapshot.created', { id: snapshot.id, files: snapshot.filesCount }),
      );
      ctx.refreshCockpitViews();
    }),

    vscode.commands.registerCommand('vibeguard.rollbackSnapshot', async () => {
      const snapshots = await ctx.snapshotManager.listSnapshots();
      if (snapshots.length === 0) {
        void vscode.window.showInformationMessage(t('notify.rollback.none'));
        return;
      }

      let target: SnapshotMeta | undefined = snapshots[0];
      if (snapshots.length > 1) {
        const dateLocale = getLocale() === 'fr' ? 'fr-FR' : 'en-US';
        const picked = await vscode.window.showQuickPick(
          snapshots.map((snap) => ({
            label: snap.id,
            description: new Date(snap.createdAt).toLocaleString(dateLocale),
            detail: snap.message,
            snapshot: snap,
          })),
          { placeHolder: t('notify.rollback.pickPlaceholder') },
        );
        target = picked?.snapshot;
      }

      if (!target) {
        return;
      }

      const impactedFiles = await ctx.snapshotManager.getImpactedFiles(target.ref);
      const previewList =
        impactedFiles.length > 0
          ? impactedFiles.slice(0, 20).join('\n• ')
          : t('notify.rollback.noTrackedFiles');
      const extraCount =
        impactedFiles.length > 20
          ? t('notify.rollback.extraFiles', { count: impactedFiles.length - 20 })
          : '';

      const confirmBtn = t('notify.rollback.confirmButton');
      const confirmation = await vscode.window.showWarningMessage(
        t('notify.rollback.confirmMessage', { id: target.id }),
        {
          modal: true,
          detail: t('notify.rollback.confirmDetail', {
            count: impactedFiles.length,
            list: previewList,
            extra: extraCount,
          }),
        },
        confirmBtn,
      );

      if (confirmation !== confirmBtn) {
        return;
      }

      const rollbackResult = await ctx.snapshotManager.rollbackToSnapshot(target.ref);
      if (!rollbackResult.restored) {
        void vscode.window.showErrorMessage(
          t('notify.rollback.failed', { error: rollbackResult.errorMessage ?? 'unknown error' }),
        );
        return;
      }

      ctx.outputChannel.appendLine(
        `Rollback completed to ${target.ref} (backup: ${rollbackResult.backupSnapshot?.ref ?? 'none'})`,
      );
      void vscode.window.showInformationMessage(t('notify.rollback.success', { id: target.id }));
      await ctx.refreshBlastRadius();
    }),
  ];
}
