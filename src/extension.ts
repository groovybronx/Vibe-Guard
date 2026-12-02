import * as path from 'node:path';
import * as vscode from 'vscode';
import { getConfig, IGNORED_DIRECTORIES, onConfigChange } from './config';
import { analyzeBlastRadius, isIgnoredPath } from './git/blastRadius';
import { GitClient } from './git/gitClient';
import { SnapshotManager } from './git/snapshotManager';
import { getLocale, resolveLocale, setLocale, t } from './i18n';
import { analyzeDocument, isSupportedRadarFile } from './radar/analyzer';
import { buildFixPrompt } from './radar/promptBuilder';
import { detectWorkspaceStack, hasLaunchConfig, writeLaunchConfig } from './setup/debugConfig';
import { protectEnvInGitignore } from './setup/envGuard';
import type { SnapshotMeta, VibeGuardConfig } from './types';
import { VibeGuardCodeActionProvider } from './ui/codeActions';
import { type CockpitNode, CockpitProvider, PREFLIGHT_STATE_KEY } from './ui/cockpitProvider';
import { DiagnosticsController } from './ui/diagnostics';
import { type PreflightStateMap, toggleManualPreflightState } from './ui/preflight';
import { StatusBarController } from './ui/statusBar';

let outputChannel: vscode.OutputChannel | undefined;

function toWorkspaceRelativePath(uri: vscode.Uri, workspaceRoot: string): string {
  const relative = path.relative(workspaceRoot, uri.fsPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return uri.fsPath.replace(/\\/g, '/');
  }
  return relative.replace(/\\/g, '/');
}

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
 * Activates the VibeGuard extension (Git safety net, Blast Radius, local Radar, and Cockpit).
 */
export function activate(context: vscode.ExtensionContext): void {
  outputChannel = vscode.window.createOutputChannel('VibeGuard');
  context.subscriptions.push(outputChannel);

  let currentConfig: VibeGuardConfig = getConfig();
  setLocale(resolveLocale(currentConfig.language, vscode.env.language));

  const statusBar = new StatusBarController();
  const diagnosticsController = new DiagnosticsController();
  context.subscriptions.push(statusBar, diagnosticsController);

  context.subscriptions.push(
    vscode.languages.registerHoverProvider({ scheme: 'file' }, diagnosticsController),
    vscode.languages.registerCodeActionsProvider(
      { scheme: 'file' },
      new VibeGuardCodeActionProvider(),
      { providedCodeActionKinds: VibeGuardCodeActionProvider.providedCodeActionKinds },
    ),
  );

  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  if (!workspaceFolder) {
    outputChannel.appendLine('VibeGuard: no workspace folder open.');
    return;
  }

  const workspaceRoot = workspaceFolder.uri.fsPath;
  const gitClient = new GitClient(workspaceRoot);
  const snapshotManager = new SnapshotManager(gitClient);
  const notifiedSensitiveFiles = new Set<string>();
  let blastDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  let radarDebounceTimer: ReturnType<typeof setTimeout> | undefined;

  const cockpitProvider = new CockpitProvider(workspaceRoot, context.workspaceState, async () => {
    const [isGitRepo, launchExists] = await Promise.all([
      gitClient.isRepository(),
      hasLaunchConfig(workspaceRoot),
    ]);
    if (!isGitRepo) {
      return {
        isGitRepo: false,
        hasLaunchConfig: launchExists,
        latestSnapshot: null,
        blastRadius: null,
        diagnosticEntries: diagnosticsController.getAllEntries(),
      };
    }

    const [snapshots, blastRadius] = await Promise.all([
      snapshotManager.listSnapshots(),
      analyzeBlastRadius(gitClient, currentConfig),
    ]);

    return {
      isGitRepo: true,
      hasLaunchConfig: launchExists,
      latestSnapshot: snapshots[0] ?? null,
      blastRadius,
      diagnosticEntries: diagnosticsController.getAllEntries(),
    };
  });

  const cockpitTreeView = vscode.window.createTreeView('vibeguard.cockpit', {
    treeDataProvider: cockpitProvider,
    showCollapseAll: true,
  });
  context.subscriptions.push(
    cockpitProvider,
    cockpitTreeView,
    diagnosticsController.onDidChangeDiagnostics(() => {
      cockpitProvider.refresh();
    }),
  );

  const runRadarForDocument = async (document: vscode.TextDocument): Promise<number> => {
    try {
      if (document.uri.scheme !== 'file') {
        return 0;
      }
      const relPath = toWorkspaceRelativePath(document.uri, workspaceRoot);
      if (!isSupportedRadarFile(relPath)) {
        return 0;
      }
      const findings = await analyzeDocument(relPath, document.getText());
      diagnosticsController.updateDiagnostics(document.uri, findings);
      return findings.length;
    } catch (error: unknown) {
      outputChannel?.appendLine(`VibeGuard radar error: ${String(error)}`);
      return 0;
    }
  };

  const scheduleRadarScan = (document: vscode.TextDocument): void => {
    if (radarDebounceTimer) {
      clearTimeout(radarDebounceTimer);
    }
    const delay = Math.max(50, currentConfig.radarDebounceMs);
    radarDebounceTimer = setTimeout(() => {
      void runRadarForDocument(document);
    }, delay);
  };

  const refreshBlastRadius = async (): Promise<void> => {
    try {
      const isRepo = await gitClient.isRepository();
      if (!isRepo) {
        statusBar.showUninitialized();
        cockpitProvider.refresh();
        return;
      }

      const report = await analyzeBlastRadius(gitClient, currentConfig);
      statusBar.updateBlastRadius(report);
      cockpitProvider.refresh();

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
        const createBtn = t('notify.action.createSnapshot');
        const rollbackBtn = t('notify.action.rollback');
        const choice = await vscode.window.showWarningMessage(
          t('notify.sensitiveFile', { files: newlyTouched.join(', ') }),
          createBtn,
          rollbackBtn,
        );
        if (choice === createBtn) {
          await vscode.commands.executeCommand('vibeguard.createSnapshot');
        } else if (choice === rollbackBtn) {
          await vscode.commands.executeCommand('vibeguard.rollbackSnapshot');
        }
      }
    } catch (error: unknown) {
      outputChannel?.appendLine(`VibeGuard refresh error: ${String(error)}`);
    }
  };

  const scheduleBlastRefresh = (): void => {
    if (blastDebounceTimer) {
      clearTimeout(blastDebounceTimer);
    }
    const delay = Math.max(300, currentConfig.radarDebounceMs);
    blastDebounceTimer = setTimeout(() => {
      void refreshBlastRadius();
    }, delay);
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.initGit', async () => {
      const result = await gitClient.initRepository();
      if (!result.success) {
        void vscode.window.showErrorMessage(
          t('notify.initGit.failed', { error: result.errorMessage ?? 'unknown error' }),
        );
        return;
      }
      const suffix = result.createdGitignore ? t('notify.initGit.gitignoreSuffix') : '';
      void vscode.window.showInformationMessage(t('notify.initGit.success', { suffix }));
      await refreshBlastRadius();
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.createSnapshot', async () => {
      const isRepo = await gitClient.isRepository();
      if (!isRepo) {
        void vscode.window.showWarningMessage(t('notify.snapshot.needGit'));
        return;
      }

      const snapshot = await snapshotManager.createSnapshot('manual');
      if (!snapshot) {
        void vscode.window.showInformationMessage(t('notify.snapshot.clean'));
        return;
      }

      outputChannel?.appendLine(`Snapshot created: ${snapshot.ref}`);
      void vscode.window.showInformationMessage(
        t('notify.snapshot.created', { id: snapshot.id, files: snapshot.filesCount }),
      );
      cockpitProvider.refresh();
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.rollbackSnapshot', async () => {
      const snapshots = await snapshotManager.listSnapshots();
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

      const impactedFiles = await snapshotManager.getImpactedFiles(target.ref);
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

      const rollbackResult = await snapshotManager.rollbackToSnapshot(target.ref);
      if (!rollbackResult.restored) {
        void vscode.window.showErrorMessage(
          t('notify.rollback.failed', { error: rollbackResult.errorMessage ?? 'unknown error' }),
        );
        return;
      }

      outputChannel?.appendLine(
        `Rollback completed to ${target.ref} (backup: ${rollbackResult.backupSnapshot?.ref ?? 'none'})`,
      );
      void vscode.window.showInformationMessage(t('notify.rollback.success', { id: target.id }));
      await refreshBlastRadius();
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.scanWorkspace', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        void vscode.window.showInformationMessage(t('notify.scan.noEditor'));
        return;
      }
      const count = await runRadarForDocument(editor.document);
      void vscode.window.showInformationMessage(
        count === 0 ? t('notify.scan.clean') : t('notify.scan.found', { count }),
      );
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      'vibeguard.copyFixPrompt',
      async (uriOrNode?: vscode.Uri | CockpitNode, diagnostic?: vscode.Diagnostic) => {
        let finding =
          uriOrNode && 'kind' in uriOrNode && uriOrNode.kind === 'radarAlert'
            ? uriOrNode.entry.finding
            : undefined;

        if (!finding && uriOrNode instanceof vscode.Uri && diagnostic) {
          finding = diagnosticsController.findFindingForDiagnostic(uriOrNode, diagnostic);
        }

        if (!finding) {
          void vscode.window.showWarningMessage(t('notify.copyPrompt.selectDiagnostic'));
          return;
        }
        const prompt = buildFixPrompt(finding);
        await vscode.env.clipboard.writeText(prompt);
        void vscode.window.showInformationMessage(t('notify.copyPrompt.copied'));
      },
    ),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.refreshCockpit', async () => {
      await refreshBlastRadius();
      cockpitProvider.refresh();
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.togglePreflightItem', async (itemId?: string) => {
      if (!itemId) {
        return;
      }
      const currentState = context.workspaceState.get<PreflightStateMap>(PREFLIGHT_STATE_KEY, {});
      const nextState = toggleManualPreflightState(currentState, itemId);
      await context.workspaceState.update(PREFLIGHT_STATE_KEY, nextState);
      cockpitProvider.refresh();
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.protectEnv', async () => {
      try {
        const result = await protectEnvInGitignore(workspaceRoot);
        cockpitProvider.refresh();
        if (!result.changed) {
          void vscode.window.showInformationMessage(t('notify.protectEnv.alreadyProtected'));
          return;
        }
        void vscode.window.showInformationMessage(
          t('notify.protectEnv.updated', { entries: result.addedEntries.join(', ') }),
        );
      } catch (error: unknown) {
        void vscode.window.showErrorMessage(
          t('notify.protectEnv.failed', { error: String(error) }),
        );
      }
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.initDebugConfig', async () => {
      try {
        const stack = await detectWorkspaceStack(workspaceRoot);
        const exists = await hasLaunchConfig(workspaceRoot);
        let overwrite = false;

        if (exists) {
          const confirmBtn = t('notify.debugConfig.overwriteButton');
          const choice = await vscode.window.showWarningMessage(
            t('notify.debugConfig.overwriteConfirm', { stack }),
            { modal: true },
            confirmBtn,
          );
          if (choice !== confirmBtn) {
            return;
          }
          overwrite = true;
        }

        const result = await writeLaunchConfig(workspaceRoot, stack, overwrite);
        if (!result.written) {
          return;
        }

        cockpitProvider.refresh();
        const startBtn = t('notify.debugConfig.startButton');
        const action = await vscode.window.showInformationMessage(
          t('notify.debugConfig.created', { stack }),
          startBtn,
        );
        if (action === startBtn) {
          await vscode.commands.executeCommand('workbench.action.debug.start');
        }
      } catch (error: unknown) {
        void vscode.window.showErrorMessage(
          t('notify.debugConfig.failed', { error: String(error) }),
        );
      }
    }),
  );

  // Blast Radius file watcher
  const watcher = vscode.workspace.createFileSystemWatcher('**/*');
  const onFileEvent = (uri: vscode.Uri): void => {
    if (!shouldIgnoreUri(uri, workspaceRoot)) {
      scheduleBlastRefresh();
    }
  };
  context.subscriptions.push(
    watcher,
    watcher.onDidChange(onFileEvent),
    watcher.onDidCreate(onFileEvent),
    watcher.onDidDelete(onFileEvent),
  );

  // Radar listeners
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((document) => {
      scheduleRadarScan(document);
    }),
    vscode.workspace.onDidOpenTextDocument((document) => {
      void runRadarForDocument(document);
    }),
  );

  // Dynamic configuration & hot-reload language listener
  context.subscriptions.push(
    onConfigChange((updatedConfig) => {
      currentConfig = updatedConfig;
      const nextLocale = resolveLocale(updatedConfig.language, vscode.env.language);
      setLocale(nextLocale);

      statusBar.refreshLabels();
      cockpitProvider.refresh();
      scheduleBlastRefresh();

      for (const document of vscode.workspace.textDocuments) {
        void runRadarForDocument(document);
      }
    }),
  );

  context.subscriptions.push({
    dispose: () => {
      if (blastDebounceTimer) {
        clearTimeout(blastDebounceTimer);
      }
      if (radarDebounceTimer) {
        clearTimeout(radarDebounceTimer);
      }
    },
  });

  outputChannel.appendLine(
    `VibeGuard activated for workspace: ${workspaceRoot} (locale=${getLocale()})`,
  );
  void refreshBlastRadius();
  if (vscode.window.activeTextEditor) {
    void runRadarForDocument(vscode.window.activeTextEditor.document);
  }
}

/**
 * Deactivates the VibeGuard extension and releases resources.
 */
export function deactivate(): void {
  outputChannel?.dispose();
  outputChannel = undefined;
}
