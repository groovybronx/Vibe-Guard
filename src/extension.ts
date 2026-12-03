import { execFile } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import {
  buildManagedSection,
  detectProjectContextFromPackageJson,
  hasSyncChanges,
  mergeAgentsMarkdown,
  VIBEGUARD_START_MARKER,
} from './agents/agentsSync';
import {
  createInitialTrackerState,
  deriveRecommendedRules,
  getPendingRuleCount,
  markRulesSynced,
  recordOccurrence,
  type RuleTrackerState,
} from './agents/ruleTracker';
import { getConfig, IGNORED_DIRECTORIES, onConfigChange } from './config';
import { buildDebugPrompt, type DebugRadarAlert } from './debug/debugPackager';
import { TerminalMonitor } from './debug/terminalMonitor';
import { analyzeBlastRadius, isIgnoredPath } from './git/blastRadius';
import { GitClient } from './git/gitClient';
import { SnapshotManager } from './git/snapshotManager';
import { getLocale, resolveLocale, setLocale, t } from './i18n';
import { analyzeDocument, isSupportedRadarFile } from './radar/analyzer';
import { buildFixPrompt } from './radar/promptBuilder';
import {
  detectReleaseProjectProfile,
  generateReleaseGuardFiles,
  inspectReleaseSetup,
} from './release/releaseGuard';
import { detectWorkspaceStack, hasLaunchConfig, writeLaunchConfig } from './setup/debugConfig';
import { protectEnvInGitignore } from './setup/envGuard';
import {
  countWorkspaceCriticalSecrets,
  evaluatePublicPushSafety,
  isValidRepoSlug,
  normalizeRepoSlug,
  selectGithubCreationStrategy,
} from './setup/githubGuard';
import {
  getWorkspaceCiScripts,
  hasGithubWorkflow,
  writeGithubCiWorkflow,
} from './setup/githubWorkflow';
import type { SnapshotMeta, VibeGuardConfig } from './types';
import { ArchitectureWebviewController } from './ui/architectureWebview';
import { VibeGuardCodeActionProvider } from './ui/codeActions';
import { buildDashboardState } from './ui/dashboardModel';
import { DashboardViewProvider } from './ui/dashboardViewProvider';
import { DiagnosticsController } from './ui/diagnostics';
import {
  isEnvIgnoredInGitignore,
  type PreflightStateMap,
  toggleManualPreflightState,
} from './ui/preflight';
import { PREFLIGHT_STATE_KEY, PreflightViewProvider } from './ui/preflightViewProvider';
import { type RadarNode, RadarViewProvider, summarizeRadarEntries } from './ui/radarViewProvider';
import { StatusBarController } from './ui/statusBar';

const execFileAsync = promisify(execFile);
const RULE_TRACKER_STATE_KEY = 'vibeguard.ruleTrackerState';

function readSafeTrackerState(workspaceState: vscode.Memento): RuleTrackerState {
  const raw = workspaceState.get<unknown>(RULE_TRACKER_STATE_KEY);
  if (
    raw &&
    typeof raw === 'object' &&
    'version' in raw &&
    (raw as { version?: unknown }).version === 1 &&
    'occurrences' in raw &&
    typeof (raw as { occurrences?: unknown }).occurrences === 'object' &&
    (raw as { occurrences?: unknown }).occurrences !== null
  ) {
    const candidate = raw as Partial<RuleTrackerState>;
    return {
      version: 1,
      occurrences: candidate.occurrences ?? {},
      syncedRuleIds: Array.isArray(candidate.syncedRuleIds) ? candidate.syncedRuleIds : [],
    };
  }
  return createInitialTrackerState();
}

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
  const terminalMonitor = new TerminalMonitor();
  let trackerState = readSafeTrackerState(context.workspaceState);
  const lastSavedRadarSignatureByFile = new Map<string, string>();
  let recordedCycleThisSession = false;

  const persistTrackerState = async (nextState: RuleTrackerState): Promise<void> => {
    trackerState = nextState;
    try {
      await context.workspaceState.update(RULE_TRACKER_STATE_KEY, trackerState);
    } catch (error: unknown) {
      outputChannel?.appendLine(`VibeGuard tracker persist error: ${String(error)}`);
    }
  };

  const architectureWebview = new ArchitectureWebviewController(workspaceRoot, {
    getModifiedFiles: async () =>
      (await gitClient.isRepository()) ? gitClient.getDirtyFiles() : [],
    getRadarFiles: () =>
      new Set(
        diagnosticsController
          .getAllEntries()
          .map((entry) => toWorkspaceRelativePath(entry.uri, workspaceRoot)),
      ),
    onGraphScanned: (graph) => {
      if (graph.stats.cycleCount > 0 && !recordedCycleThisSession) {
        recordedCycleThisSession = true;
        void persistTrackerState(
          recordOccurrence(trackerState, {
            kind: 'architecture',
            cycleCount: graph.stats.cycleCount,
          }),
        ).then(() => {
          refreshCockpitViews();
        });
      }
    },
  });
  const notifiedSensitiveFiles = new Set<string>();
  let blastDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  let radarDebounceTimer: ReturnType<typeof setTimeout> | undefined;

  const dashboardViewProvider = new DashboardViewProvider(async () => {
    const [
      agentsExists,
      gitignoreContent,
      isGitRepo,
      launchExists,
      workflowExists,
      ciScripts,
      releaseWorkflowExists,
      releaseConfigExists,
    ] = await Promise.all([
      access(path.join(workspaceRoot, 'AGENTS.md'))
        .then(() => true)
        .catch(() => false),
      readFile(path.join(workspaceRoot, '.gitignore'), 'utf8').catch(() => null),
      gitClient.isRepository(),
      hasLaunchConfig(workspaceRoot),
      hasGithubWorkflow(workspaceRoot),
      getWorkspaceCiScripts(workspaceRoot),
      access(path.join(workspaceRoot, '.github', 'workflows', 'release-please.yml'))
        .then(() => true)
        .catch(() => false),
      access(path.join(workspaceRoot, 'release-please-config.json'))
        .then(() => true)
        .catch(() => false),
    ]);
    const hasReleaseGuard = releaseWorkflowExists || releaseConfigExists;

    const locale = getLocale() === 'fr' ? 'fr' : 'en';
    const pendingAgentsRuleCount = getPendingRuleCount(trackerState, locale);
    const isEnvIgnored = gitignoreContent !== null && isEnvIgnoredInGitignore(gitignoreContent);
    const lastFailure = terminalMonitor.getLastTerminalFailure();

    if (!isGitRepo) {
      return buildDashboardState({
        locale,
        isGitRepo: false,
        hasRemoteOrigin: false,
        hasLaunchConfig: launchExists,
        hasGithubWorkflow: workflowExists,
        hasDetectableCiScripts: ciScripts.length > 0,
        hasReleaseGuard,
        isEnvIgnored,
        hasAgentsMd: agentsExists,
        pendingAgentsRuleCount,
        latestSnapshot: null,
        blastRadius: null,
        lastTerminalFailure: lastFailure
          ? { command: lastFailure.command, exitCode: lastFailure.exitCode }
          : null,
        criticalFilesThreshold: currentConfig.blastRadius.criticalFiles,
        criticalDeletedThreshold: currentConfig.blastRadius.criticalDeletedLines,
      });
    }

    const [snapshots, blastRadius, remoteExists] = await Promise.all([
      snapshotManager.listSnapshots(),
      analyzeBlastRadius(gitClient, currentConfig),
      gitClient.hasRemoteOrigin(),
    ]);

    return buildDashboardState({
      locale,
      isGitRepo: true,
      hasRemoteOrigin: remoteExists,
      hasLaunchConfig: launchExists,
      hasGithubWorkflow: workflowExists,
      hasDetectableCiScripts: ciScripts.length > 0,
      hasReleaseGuard,
      isEnvIgnored,
      hasAgentsMd: agentsExists,
      pendingAgentsRuleCount,
      latestSnapshot: snapshots[0] ?? null,
      blastRadius,
      lastTerminalFailure: lastFailure
        ? { command: lastFailure.command, exitCode: lastFailure.exitCode }
        : null,
      criticalFilesThreshold: currentConfig.blastRadius.criticalFiles,
      criticalDeletedThreshold: currentConfig.blastRadius.criticalDeletedLines,
    });
  });

  const radarViewProvider = new RadarViewProvider(workspaceRoot, () =>
    diagnosticsController.getAllEntries(),
  );
  const preflightViewProvider = new PreflightViewProvider(
    workspaceRoot,
    context.workspaceState,
    async () => ({
      isGitRepo: await gitClient.isRepository(),
      diagnosticEntries: diagnosticsController.getAllEntries(),
    }),
  );

  const radarTreeView = vscode.window.createTreeView('vibeguard.radarView', {
    treeDataProvider: radarViewProvider,
    showCollapseAll: true,
  });
  const preflightTreeView = vscode.window.createTreeView('vibeguard.preflightView', {
    treeDataProvider: preflightViewProvider,
  });

  const updateViewMetadata = async (): Promise<void> => {
    const entries = diagnosticsController.getAllEntries();
    const summary = summarizeRadarEntries(entries);
    radarTreeView.description = t('cockpit.section.radar.summary', {
      critical: summary.critical,
      warning: summary.warning,
    });
    radarTreeView.badge =
      summary.total > 0
        ? {
            value: summary.total,
            tooltip: t('radar.view.badgeTooltip', { count: summary.total }),
          }
        : undefined;

    try {
      const progress = await preflightViewProvider.getProgress();
      preflightTreeView.description = `${progress.passed}/${progress.total}`;
    } catch {
      // Ignore preflight badge read failures.
    }
  };

  const refreshCockpitViews = (): void => {
    void dashboardViewProvider.refresh();
    radarViewProvider.refresh();
    preflightViewProvider.refresh();
    void updateViewMetadata();
  };

  context.subscriptions.push(
    terminalMonitor,
    architectureWebview,
    dashboardViewProvider,
    radarViewProvider,
    preflightViewProvider,
    radarTreeView,
    preflightTreeView,
    vscode.window.registerWebviewViewProvider('vibeguard.dashboardView', dashboardViewProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.registerWebviewViewProvider(
      'vibeguard.architecturePanelView',
      architectureWebview,
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    terminalMonitor.onDidChangeFailure((failure) => {
      if (failure) {
        void persistTrackerState(
          recordOccurrence(trackerState, {
            kind: 'terminal',
            command: failure.command,
            exitCode: failure.exitCode,
            output: failure.output,
          }),
        ).then(() => {
          refreshCockpitViews();
        });
      } else {
        refreshCockpitViews();
      }
    }),
    diagnosticsController.onDidChangeDiagnostics(() => {
      refreshCockpitViews();
    }),
  );

  void updateViewMetadata();

  const runRadarForDocument = async (
    document: vscode.TextDocument,
    options: { recordTracker?: boolean } = {},
  ): Promise<number> => {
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

      if (options.recordTracker) {
        const uniqueRuleIds = Array.from(new Set(findings.map((f) => f.ruleId))).sort();
        const signature = uniqueRuleIds.join('|');
        const prevSignature = lastSavedRadarSignatureByFile.get(relPath);
        lastSavedRadarSignatureByFile.set(relPath, signature);

        if (uniqueRuleIds.length > 0 && signature !== prevSignature) {
          let nextState = trackerState;
          for (const ruleId of uniqueRuleIds) {
            nextState = recordOccurrence(nextState, { kind: 'radar', ruleId });
          }
          await persistTrackerState(nextState);
          refreshCockpitViews();
        }
      }

      return findings.length;
    } catch (error: unknown) {
      outputChannel?.appendLine(`VibeGuard radar error: ${String(error)}`);
      return 0;
    }
  };

  const scheduleRadarScan = (
    document: vscode.TextDocument,
    options: { recordTracker?: boolean } = {},
  ): void => {
    if (radarDebounceTimer) {
      clearTimeout(radarDebounceTimer);
    }
    const delay = Math.max(50, currentConfig.radarDebounceMs);
    radarDebounceTimer = setTimeout(() => {
      void runRadarForDocument(document, options);
    }, delay);
  };

  const refreshBlastRadius = async (): Promise<void> => {
    try {
      const isRepo = await gitClient.isRepository();
      if (!isRepo) {
        statusBar.showUninitialized();
        refreshCockpitViews();
        return;
      }

      const report = await analyzeBlastRadius(gitClient, currentConfig);
      statusBar.updateBlastRadius(report);
      refreshCockpitViews();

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
      refreshCockpitViews();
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
      async (uriOrNode?: vscode.Uri | RadarNode, diagnostic?: vscode.Diagnostic) => {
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
      refreshCockpitViews();
    }),
    vscode.commands.registerCommand('vibeguard.openSettings', async () => {
      await vscode.commands.executeCommand('workbench.action.openSettings', 'vibeguard.');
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
      refreshCockpitViews();
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.protectEnv', async () => {
      try {
        const result = await protectEnvInGitignore(workspaceRoot);
        refreshCockpitViews();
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

        refreshCockpitViews();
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

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.initGithubRepo', async () => {
      try {
        const isRepo = await gitClient.isRepository();
        if (!isRepo) {
          void vscode.window.showWarningMessage(t('github.repo.needGit'));
          return;
        }
        const hasCommits = await gitClient.hasCommits();
        if (!hasCommits) {
          void vscode.window.showWarningMessage(t('github.repo.needCommit'));
          return;
        }
        if (await gitClient.hasRemoteOrigin()) {
          void vscode.window.showInformationMessage(t('github.repo.alreadyHasOrigin'));
          return;
        }

        const defaultSlug = normalizeRepoSlug(path.basename(workspaceRoot));
        const repoName = await vscode.window.showInputBox({
          prompt: t('github.repo.namePrompt'),
          value: defaultSlug,
          validateInput: (val) =>
            isValidRepoSlug(val.trim()) ? undefined : t('github.repo.nameInvalid'),
        });
        if (!repoName) {
          return;
        }
        const slug = repoName.trim();

        const visibilityPick = await vscode.window.showQuickPick(
          [
            {
              label: t('github.repo.visibilityPrivate'),
              description: t('github.repo.visibilityPrivateDesc'),
              isPrivate: true,
            },
            {
              label: t('github.repo.visibilityPublic'),
              description: t('github.repo.visibilityPublicDesc'),
              isPrivate: false,
            },
          ],
          { placeHolder: t('github.repo.visibilityPlaceholder') },
        );
        if (!visibilityPick) {
          return;
        }

        // Public-push secret guard
        if (!visibilityPick.isPrivate) {
          let gitignoreContent = '';
          try {
            gitignoreContent = await readFile(path.join(workspaceRoot, '.gitignore'), 'utf8');
          } catch {
            gitignoreContent = '';
          }
          const envIgnored = isEnvIgnoredInGitignore(gitignoreContent);
          const criticalSecretsCount = await countWorkspaceCriticalSecrets(workspaceRoot);
          const safety = evaluatePublicPushSafety({ envIgnored, criticalSecretsCount });

          if (!safety.allowed) {
            const protectBtn = !envIgnored ? t('cockpit.preflight.protectEnvAction') : undefined;
            const modalActions = protectBtn ? [protectBtn] : [];
            const chosen = await vscode.window.showErrorMessage(
              t('github.repo.publicBlocked'),
              {
                modal: true,
                detail: safety.reasons.map((r) => `• ${r}`).join('\n'),
              },
              ...modalActions,
            );
            if (protectBtn && chosen === protectBtn) {
              await vscode.commands.executeCommand('vibeguard.protectEnv');
            }
            return;
          }
        }

        const visibilityLabel = visibilityPick.isPrivate
          ? t('github.repo.visibilityPrivate')
          : t('github.repo.visibilityPublic');
        const confirmBtn = t('github.repo.confirmNetworkButton');
        const confirmed = await vscode.window.showInformationMessage(
          t('github.repo.confirmNetwork', { visibility: visibilityLabel, name: slug }),
          { modal: true },
          confirmBtn,
        );
        if (confirmed !== confirmBtn) {
          return;
        }

        let ghAuthenticated = false;
        try {
          await execFileAsync('gh', ['auth', 'status'], { cwd: workspaceRoot, timeout: 10_000 });
          ghAuthenticated = true;
        } catch {
          ghAuthenticated = false;
        }

        let ideSession: vscode.AuthenticationSession | undefined;
        if (!ghAuthenticated) {
          try {
            ideSession = await vscode.authentication.getSession('github', ['repo'], {
              createIfNone: true,
            });
          } catch {
            ideSession = undefined;
          }
        }

        const strategy = selectGithubCreationStrategy(ghAuthenticated, Boolean(ideSession));
        if (strategy === 'none') {
          void vscode.window.showErrorMessage(t('github.repo.noAuth'));
          return;
        }

        let repoUrl = '';
        if (strategy === 'gh-cli') {
          const visibilityFlag = visibilityPick.isPrivate ? '--private' : '--public';
          const { stdout } = await execFileAsync(
            'gh',
            ['repo', 'create', slug, visibilityFlag, '--source=.', '--remote=origin', '--push'],
            { cwd: workspaceRoot, timeout: 30_000 },
          );
          const urlMatch = /https:\/\/github\.com\/[^\s]+/.exec(stdout);
          repoUrl = urlMatch ? urlMatch[0] : `https://github.com/${slug}`;
        } else if (ideSession) {
          const response = await fetch('https://api.github.com/user/repos', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${ideSession.accessToken}`,
              Accept: 'application/vnd.github+json',
              'Content-Type': 'application/json',
              'User-Agent': 'VibeGuard-Extension',
            },
            body: JSON.stringify({
              name: slug,
              private: visibilityPick.isPrivate,
            }),
          });

          if (!response.ok) {
            const errBody = await response.text();
            throw new Error(`GitHub API ${response.status}: ${errBody}`);
          }

          const payload = (await response.json()) as { clone_url?: string; html_url?: string };
          if (!payload.clone_url) {
            throw new Error('Missing clone_url in GitHub API response.');
          }
          const pushRes = await gitClient.addRemoteAndPush(payload.clone_url, 'main');
          if (!pushRes.ok) {
            throw new Error(pushRes.stderr || pushRes.errorMessage || 'git push failed');
          }
          repoUrl = payload.html_url ?? payload.clone_url;
        }

        refreshCockpitViews();
        const openBtn = t('github.repo.openUrl');
        const action = await vscode.window.showInformationMessage(
          t('github.repo.created', { url: repoUrl }),
          openBtn,
        );
        if (action === openBtn && repoUrl.startsWith('https://')) {
          await vscode.env.openExternal(vscode.Uri.parse(repoUrl));
        }
      } catch (error: unknown) {
        void vscode.window.showErrorMessage(t('github.repo.failed', { error: String(error) }));
      }
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.initGithubWorkflow', async () => {
      try {
        let result = await writeGithubCiWorkflow(workspaceRoot, false);
        if (result.alreadyExists) {
          const confirmBtn = t('github.workflow.overwriteButton');
          const choice = await vscode.window.showWarningMessage(
            t('github.workflow.overwriteConfirm'),
            { modal: true },
            confirmBtn,
          );
          if (choice !== confirmBtn) {
            return;
          }
          result = await writeGithubCiWorkflow(workspaceRoot, true);
        }

        if (result.noScriptsDetected) {
          void vscode.window.showInformationMessage(t('github.workflow.noScripts'));
          return;
        }
        if (!result.written) {
          return;
        }

        refreshCockpitViews();
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(result.filePath));
        await vscode.window.showTextDocument(doc);
        void vscode.window.showInformationMessage(
          t('github.workflow.created', {
            pm: result.packageManager,
            scripts: result.scripts.join(', '),
          }),
        );
      } catch (error: unknown) {
        void vscode.window.showErrorMessage(t('github.workflow.failed', { error: String(error) }));
      }
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.packageDebugPrompt', async () => {
      try {
        const failure = terminalMonitor.getLastTerminalFailure();
        let command: string | undefined;
        let exitCode: number | undefined;
        let errorOutput = '';

        const activeEditor = vscode.window.activeTextEditor;
        const selectedText =
          activeEditor && !activeEditor.selection.isEmpty
            ? activeEditor.document.getText(activeEditor.selection).trim()
            : '';

        if (failure) {
          command = failure.command;
          exitCode = failure.exitCode;
          errorOutput = failure.output.trim().length > 0 ? failure.output : selectedText;
        } else if (selectedText.length > 0) {
          errorOutput = selectedText;
        } else {
          const typedError = await vscode.window.showInputBox({
            prompt: t('notify.debugPackager.inputPrompt'),
            placeHolder: t('notify.debugPackager.inputPlaceholder'),
            ignoreFocusOut: true,
          });
          if (!typedError || typedError.trim().length === 0) {
            return;
          }
          errorOutput = typedError.trim();
        }

        const isRepo = await gitClient.isRepository();
        const [modifiedFiles, diffSnippet] = isRepo
          ? await Promise.all([gitClient.getDirtyFiles(), gitClient.getRecentDiffSnippet(80)])
          : [[], ''];

        const touchedSet = new Set(modifiedFiles);
        if (activeEditor && activeEditor.document.uri.scheme === 'file') {
          touchedSet.add(toWorkspaceRelativePath(activeEditor.document.uri, workspaceRoot));
        }

        const radarAlerts: DebugRadarAlert[] = diagnosticsController
          .getAllEntries()
          .map((entry) => ({
            filePath: toWorkspaceRelativePath(entry.uri, workspaceRoot),
            line: entry.finding.range.start.line + 1,
            ruleId: entry.finding.ruleId,
            riskSummary: entry.finding.riskSummary,
          }))
          .filter((alert) => touchedSet.size === 0 || touchedSet.has(alert.filePath));

        const prompt = buildDebugPrompt({
          command,
          exitCode,
          errorOutput,
          modifiedFiles,
          diffSnippet: diffSnippet || selectedText,
          radarAlerts,
        });

        await vscode.env.clipboard.writeText(prompt);
        const previewBtn = t('notify.debugPackager.previewButton');
        const action = await vscode.window.showInformationMessage(
          t('notify.debugPackager.copied'),
          previewBtn,
        );
        if (action === previewBtn) {
          const doc = await vscode.workspace.openTextDocument({
            content: prompt,
            language: 'markdown',
          });
          await vscode.window.showTextDocument(doc, { preview: true });
        }
      } catch (error: unknown) {
        outputChannel?.appendLine(`VibeGuard debug packager error: ${String(error)}`);
      }
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.openArchitectureMap', async () => {
      try {
        const activeEditor = vscode.window.activeTextEditor;
        const activeRelPath =
          activeEditor && activeEditor.document.uri.scheme === 'file'
            ? toWorkspaceRelativePath(activeEditor.document.uri, workspaceRoot)
            : undefined;
        await architectureWebview.openOrRefresh(activeRelPath);
      } catch (error: unknown) {
        outputChannel?.appendLine(`VibeGuard architecture map error: ${String(error)}`);
      }
    }),
    vscode.commands.registerCommand('vibeguard.syncAgentsMd', async () => {
      try {
        const agentsPath = path.join(workspaceRoot, 'AGENTS.md');
        const pkgPath = path.join(workspaceRoot, 'package.json');

        const [existingContent, pkgContent] = await Promise.all([
          readFile(agentsPath, 'utf8').catch(() => null),
          readFile(pkgPath, 'utf8').catch(() => null),
        ]);

        const locale = getLocale() === 'fr' ? 'fr' : 'en';
        const projectContext = detectProjectContextFromPackageJson(
          pkgContent,
          path.basename(workspaceRoot),
        );
        const rules = deriveRecommendedRules(trackerState, locale);
        const managedSection = buildManagedSection(rules, locale, projectContext);
        const nextContent = mergeAgentsMarkdown(existingContent, managedSection, projectContext);

        if (!hasSyncChanges(existingContent, nextContent)) {
          void vscode.window.showInformationMessage(t('agents.sync.alreadyUpToDate'));
          return;
        }

        const confirmMessage =
          existingContent === null
            ? t('agents.sync.confirmCreate', { count: rules.length })
            : t('agents.sync.confirmUpdate', { count: rules.length });
        const confirmBtn = t('agents.sync.confirmButton');
        const choice = await vscode.window.showInformationMessage(
          confirmMessage,
          { modal: true },
          confirmBtn,
        );
        if (choice !== confirmBtn) {
          return;
        }

        await writeFile(agentsPath, nextContent, 'utf8');
        await persistTrackerState(markRulesSynced(trackerState, rules));
        refreshCockpitViews();

        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(agentsPath));
        const editor = await vscode.window.showTextDocument(doc, { preview: false });
        const markerLine = nextContent
          .split('\n')
          .findIndex((line) => line.includes(VIBEGUARD_START_MARKER));
        if (markerLine >= 0) {
          const range = new vscode.Range(markerLine, 0, markerLine, 0);
          editor.selection = new vscode.Selection(range.start, range.start);
          editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
        }

        void vscode.window.showInformationMessage(t('agents.sync.done', { count: rules.length }));
      } catch (error: unknown) {
        outputChannel?.appendLine(`VibeGuard AGENTS.md sync error: ${String(error)}`);
        void vscode.window.showErrorMessage(t('agents.sync.failed', { error: String(error) }));
      }
    }),
    vscode.commands.registerCommand('vibeguard.resetAgentsTracker', async () => {
      lastSavedRadarSignatureByFile.clear();
      recordedCycleThisSession = false;
      await persistTrackerState(createInitialTrackerState());
      refreshCockpitViews();
      void vscode.window.showInformationMessage(t('agents.tracker.resetDone'));
    }),
    vscode.commands.registerCommand('vibeguard.initReleaseGuard', async () => {
      try {
        const isRepo = await gitClient.isRepository();
        const hasRemote = isRepo ? await gitClient.hasRemoteOrigin() : false;
        if (!isRepo || !hasRemote) {
          void vscode.window.showWarningMessage(t('releaseGuard.needGitRemote'));
          return;
        }

        const candidateFiles = [
          'package.json',
          'pyproject.toml',
          '.github/workflows/release-please.yml',
          'release-please-config.json',
          'CHANGELOG.md',
        ];
        const existingPaths = (
          await Promise.all(
            candidateFiles.map(async (rel) =>
              (await access(path.join(workspaceRoot, rel))
                .then(() => true)
                .catch(() => false))
                ? rel
                : null,
            ),
          )
        ).filter((p): p is string => p !== null);

        const status = inspectReleaseSetup(existingPaths);
        if (status.hasWorkflowOrConfig) {
          const overwriteBtn = t('releaseGuard.overwriteButton');
          const choice = await vscode.window.showWarningMessage(
            t('releaseGuard.overwriteConfirm'),
            { modal: true },
            overwriteBtn,
          );
          if (choice !== overwriteBtn) {
            return;
          }
        }

        const [packageJsonContent, pyprojectContent] = await Promise.all([
          readFile(path.join(workspaceRoot, 'package.json'), 'utf8').catch(() => null),
          readFile(path.join(workspaceRoot, 'pyproject.toml'), 'utf8').catch(() => null),
        ]);

        const profile = detectReleaseProjectProfile(
          existingPaths,
          packageJsonContent,
          pyprojectContent,
        );
        const generated = generateReleaseGuardFiles(profile, 'main', {
          hasExistingChangelog: status.hasChangelog,
        });

        const workflowPath = path.join(workspaceRoot, '.github', 'workflows', 'release-please.yml');
        const configPath = path.join(workspaceRoot, 'release-please-config.json');
        const manifestPath = path.join(workspaceRoot, '.release-please-manifest.json');
        const changelogPath = path.join(workspaceRoot, 'CHANGELOG.md');

        await mkdir(path.dirname(workflowPath), { recursive: true });
        const writes: Promise<void>[] = [
          writeFile(workflowPath, generated.workflowYaml, 'utf8'),
          writeFile(configPath, generated.configJson, 'utf8'),
          writeFile(manifestPath, generated.manifestJson, 'utf8'),
        ];
        if (generated.changelogMd !== null) {
          writes.push(writeFile(changelogPath, generated.changelogMd, 'utf8'));
        }
        await Promise.all(writes);
        refreshCockpitViews();

        const targetToOpen = generated.changelogMd !== null ? changelogPath : workflowPath;
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(targetToOpen));
        await vscode.window.showTextDocument(doc, { preview: false });

        const openWorkflowBtn = t('releaseGuard.openWorkflow');
        const action = await vscode.window.showInformationMessage(
          t('releaseGuard.created', {
            type: profile.releaseType,
            version: profile.version,
          }),
          openWorkflowBtn,
        );
        if (action === openWorkflowBtn) {
          const wfDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(workflowPath));
          await vscode.window.showTextDocument(wfDoc, { preview: false });
        }
      } catch (error: unknown) {
        outputChannel?.appendLine(`VibeGuard release guard error: ${String(error)}`);
        void vscode.window.showErrorMessage(t('releaseGuard.failed', { error: String(error) }));
      }
    }),
  );

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (!editor || editor.document.uri.scheme !== 'file') {
        return;
      }
      const relPath = toWorkspaceRelativePath(editor.document.uri, workspaceRoot);
      architectureWebview.notifyActiveFileChanged(relPath);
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
      scheduleRadarScan(document, { recordTracker: true });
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
      refreshCockpitViews();
      void architectureWebview.refresh();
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
