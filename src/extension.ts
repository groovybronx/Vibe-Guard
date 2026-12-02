import * as path from 'node:path';
import * as vscode from 'vscode';
import { getConfig, IGNORED_DIRECTORIES, onConfigChange } from './config';
import { analyzeBlastRadius, isIgnoredPath } from './git/blastRadius';
import { GitClient } from './git/gitClient';
import { SnapshotManager } from './git/snapshotManager';
import type { SnapshotMeta, VibeGuardConfig } from './types';
import { StatusBarController } from './ui/statusBar';

let outputChannel: vscode.OutputChannel | undefined;

function shouldIgnoreUri(uri: vscode.Uri, workspaceRoot: string): boolean {
  const relative = path.relative(workspaceRoot, uri.fsPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return true;
  }
  const normalized = relative.replace(/\\/g, '/');
  const segments = normalized.split('/');
  if (segments.some((seg) => IGNORED_DIRECTORIES.includes(seg))) {
    return true;
  }
  return isIgnoredPath(normalized);
}

/**
 * Activates the VibeGuard extension (Session 2: Git safety net & Blast Radius).
 */
export function activate(context: vscode.ExtensionContext): void {
  outputChannel = vscode.window.createOutputChannel('VibeGuard');
  context.subscriptions.push(outputChannel);

  const statusBar = new StatusBarController();
  context.subscriptions.push(statusBar);

  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  if (!workspaceFolder) {
    outputChannel.appendLine('VibeGuard: no workspace folder open.');
    return;
  }

  const workspaceRoot = workspaceFolder.uri.fsPath;
  const gitClient = new GitClient(workspaceRoot);
  const snapshotManager = new SnapshotManager(gitClient);
  let currentConfig: VibeGuardConfig = getConfig();
  const notifiedSensitiveFiles = new Set<string>();
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;

  const refreshBlastRadius = async (): Promise<void> => {
    try {
      const isRepo = await gitClient.isRepository();
      if (!isRepo) {
        statusBar.showUninitialized();
        return;
      }

      const report = await analyzeBlastRadius(gitClient, currentConfig);
      statusBar.updateBlastRadius(report);

      // Clear previously notified files that are no longer dirty
      for (const prev of Array.from(notifiedSensitiveFiles)) {
        if (!report.sensitiveFilesTouched.includes(prev)) {
          notifiedSensitiveFiles.delete(prev);
        }
      }

      const newlyTouched = report.sensitiveFilesTouched.filter(
        (file) => !notifiedSensitiveFiles.has(file),
      );
      if (newlyTouched.length > 0) {
        for (const file of newlyTouched) {
          notifiedSensitiveFiles.add(file);
        }
        const choice = await vscode.window.showWarningMessage(
          `VibeGuard : fichier sensible modifié (${newlyTouched.join(', ')})`,
          'Créer un snapshot',
          'Rollback',
        );
        if (choice === 'Créer un snapshot') {
          await vscode.commands.executeCommand('vibeguard.createSnapshot');
        } else if (choice === 'Rollback') {
          await vscode.commands.executeCommand('vibeguard.rollbackSnapshot');
        }
      }
    } catch (error: unknown) {
      outputChannel?.appendLine(`VibeGuard refresh error: ${String(error)}`);
    }
  };

  const scheduleRefresh = (): void => {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }
    const delay = Math.max(300, currentConfig.radarDebounceMs);
    debounceTimer = setTimeout(() => {
      void refreshBlastRadius();
    }, delay);
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.initGit', async () => {
      const result = await gitClient.initRepository();
      if (!result.success) {
        void vscode.window.showErrorMessage(
          `VibeGuard : échec de l'initialisation Git (${result.errorMessage ?? 'erreur inconnue'}).`,
        );
        return;
      }
      const suffix = result.createdGitignore ? ' (.gitignore sécurisé créé)' : '';
      void vscode.window.showInformationMessage(
        `VibeGuard : dépôt Git initialisé sur main${suffix}.`,
      );
      await refreshBlastRadius();
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.createSnapshot', async () => {
      const isRepo = await gitClient.isRepository();
      if (!isRepo) {
        void vscode.window.showWarningMessage(
          'VibeGuard : initialisez d’abord un dépôt Git pour créer un snapshot.',
        );
        return;
      }

      const snapshot = await snapshotManager.createSnapshot('manual');
      if (!snapshot) {
        void vscode.window.showInformationMessage(
          'VibeGuard : aucune modification suivie à sauvegarder.',
        );
        return;
      }

      outputChannel?.appendLine(`Snapshot created: ${snapshot.ref}`);
      void vscode.window.showInformationMessage(
        `VibeGuard : snapshot créé (${snapshot.id}, ${snapshot.filesCount} fichier(s)).`,
      );
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.rollbackSnapshot', async () => {
      const snapshots = await snapshotManager.listSnapshots();
      if (snapshots.length === 0) {
        void vscode.window.showInformationMessage('VibeGuard : aucun snapshot disponible.');
        return;
      }

      let target: SnapshotMeta | undefined = snapshots[0];
      if (snapshots.length > 1) {
        const picked = await vscode.window.showQuickPick(
          snapshots.map((snap) => ({
            label: snap.id,
            description: new Date(snap.createdAt).toLocaleString(),
            detail: snap.message,
            snapshot: snap,
          })),
          { placeHolder: 'Sélectionnez le snapshot VibeGuard à restaurer' },
        );
        target = picked?.snapshot;
      }

      if (!target) {
        return;
      }

      const impactedFiles = await snapshotManager.getImpactedFiles(target.ref);
      const previewList =
        impactedFiles.length > 0
          ? impactedFiles.slice(0, 20).join('\n• ')
          : 'Aucun fichier suivi modifié.';
      const extraCount =
        impactedFiles.length > 20 ? `\n… et ${impactedFiles.length - 20} autre(s) fichier(s).` : '';

      const confirmation = await vscode.window.showWarningMessage(
        `Confirmer le rollback vers le snapshot ${target.id} ? Un snapshot de secours sera créé avant restauration.`,
        {
          modal: true,
          detail: `Fichiers concernés (${impactedFiles.length}) :\n• ${previewList}${extraCount}`,
        },
        'Restaurer le snapshot',
      );

      if (confirmation !== 'Restaurer le snapshot') {
        return;
      }

      const rollbackResult = await snapshotManager.rollbackToSnapshot(target.ref);
      if (!rollbackResult.restored) {
        void vscode.window.showErrorMessage(
          `VibeGuard : échec du rollback (${rollbackResult.errorMessage ?? 'erreur inconnue'}).`,
        );
        return;
      }

      outputChannel?.appendLine(
        `Rollback completed to ${target.ref} (backup: ${rollbackResult.backupSnapshot?.ref ?? 'none'})`,
      );
      void vscode.window.showInformationMessage(`VibeGuard : rollback effectué vers ${target.id}.`);
      await refreshBlastRadius();
    }),
  );

  const watcher = vscode.workspace.createFileSystemWatcher('**/*');
  const onFileEvent = (uri: vscode.Uri): void => {
    if (!shouldIgnoreUri(uri, workspaceRoot)) {
      scheduleRefresh();
    }
  };
  context.subscriptions.push(
    watcher,
    watcher.onDidChange(onFileEvent),
    watcher.onDidCreate(onFileEvent),
    watcher.onDidDelete(onFileEvent),
  );

  context.subscriptions.push(
    onConfigChange((updatedConfig) => {
      currentConfig = updatedConfig;
      scheduleRefresh();
    }),
  );

  context.subscriptions.push({
    dispose: () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
    },
  });

  outputChannel.appendLine(`VibeGuard activated for workspace: ${workspaceRoot}`);
  void refreshBlastRadius();
}

/**
 * Deactivates the VibeGuard extension and releases resources.
 */
export function deactivate(): void {
  outputChannel?.dispose();
  outputChannel = undefined;
}
