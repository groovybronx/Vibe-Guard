import { execFile } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import {
  buildManagedSection,
  buildPolyglotProjectContext,
  hasSyncChanges,
  mergeAgentsMarkdown,
  VIBEGUARD_START_MARKER,
} from '../core/agents/agentsSync';
import {
  createInitialTrackerState,
  deriveRecommendedRules,
  getPendingRuleCount,
  markRulesSynced,
  recordOccurrence,
  type RuleTrackerState,
} from '../core/agents/ruleTracker';
import { analyzeBlastRadius, isIgnoredPath } from '../core/git/blastRadius';
import { GitClient } from '../core/git/gitClient';
import { SnapshotManager } from '../core/git/snapshotManager';
import { getLocale, resolveLocale, setLocale, t } from '../core/i18n';
import {
  analyzeDocument,
  collectWorkspaceRadarFiles,
  isSupportedRadarFile,
} from '../core/radar/analyzer';
import { inspectWorkspaceDocHealth, type TrackedDocFileName } from '../core/docs/docHealth';
import {
  configureGithubRepoSecurity,
  createFetchGithubTransport,
  createGhCliTransport,
  type GithubApiTransport,
  type GithubRepoTarget,
  hasDependabotConfig,
  parseGithubOwnerRepo,
  writeDependabotConfig,
} from '../core/github/githubSecurity';
import {
  detectReleaseProjectProfile,
  generateReleaseGuardFiles,
  inspectReleaseSetup,
} from '../core/release/releaseGuard';
import {
  detectWorkspaceStack,
  hasLaunchConfig,
  writeLaunchConfig,
} from '../core/setup/debugConfig';
import { protectEnvInGitignore } from '../core/setup/envGuard';
import {
  buildGithubNoreplyEmail,
  isGithubEmailPrivacyError,
  isValidRepoSlug,
  normalizeRepoSlug,
  selectGithubCreationStrategy,
} from '../core/setup/githubGuard';
import {
  hasDetectableCi,
  hasGithubWorkflow,
  writeGithubCiWorkflow,
} from '../core/setup/githubWorkflow';
import {
  detectExternalTools,
  hasLefthookConfig,
  installLefthookHooks,
  writeLefthookConfig,
} from '../core/setup/hooksGuard';
import { inspectSetupGuardFiles } from '../core/setup/setupGuard';
import {
  applyWorkspaceQualityBaseline,
  hasWorkspaceQualityBaseline,
} from '../core/setup/workspaceQuality';
import { detectWorkspaceStacks } from '../core/stacks/stackRegistry';
import type { BlastRadiusLevel, SnapshotMeta, VibeGuardConfig } from '../core/types';
import { getConfig, IGNORED_DIRECTORIES, onConfigChange } from './config';
import { buildDashboardState } from './ui/dashboardModel';
import { DashboardViewProvider } from './ui/dashboardViewProvider';
import { DiagnosticsController } from './ui/diagnostics';
import { RadarViewProvider, summarizeRadarEntries } from './ui/radarViewProvider';
import { StatusBarController } from './ui/statusBar';

const execFileAsync = promisify(execFile);
const RULE_TRACKER_STATE_KEY = 'vibeguard.ruleTrackerState';
const VIBEGUARD_TERMINAL_NAME = 'VibeGuard';

function runInVibeGuardTerminal(workspaceRoot: string, command: string): void {
  const existing = vscode.window.terminals.find(
    (term) => term.name === VIBEGUARD_TERMINAL_NAME && term.exitStatus === undefined,
  );
  const terminal =
    existing ??
    vscode.window.createTerminal({
      name: VIBEGUARD_TERMINAL_NAME,
      cwd: workspaceRoot,
    });
  terminal.show(true);
  terminal.sendText(command, true);
}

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
  );

  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  if (!workspaceFolder) {
    outputChannel.appendLine('VibeGuard: no workspace folder open.');
    return;
  }

  const workspaceRoot = workspaceFolder.uri.fsPath;
  const gitClient = new GitClient(workspaceRoot);
  const snapshotManager = new SnapshotManager(gitClient);
  let trackerState = readSafeTrackerState(context.workspaceState);
  const lastSavedRadarSignatureByFile = new Map<string, string>();

  const persistTrackerState = async (nextState: RuleTrackerState): Promise<void> => {
    trackerState = nextState;
    try {
      await context.workspaceState.update(RULE_TRACKER_STATE_KEY, trackerState);
    } catch (error: unknown) {
      outputChannel?.appendLine(`VibeGuard tracker persist error: ${String(error)}`);
    }
  };

  const notifiedSensitiveFiles = new Set<string>();
  let blastDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  const radarDebounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let lastNotifiedBlastLevel: BlastRadiusLevel = 'safe';
  let lastAutoSnapshotAt = 0;
  let wasWorkingTreeDirty = false;

  const dashboardViewProvider = new DashboardViewProvider(async () => {
    const [
      agentsExists,
      setupFiles,
      isGitRepo,
      workflowExists,
      detectableCi,
      releaseWorkflowExists,
      releaseConfigExists,
      hasQualityBaseline,
      hasLefthook,
      hasDependabot,
      docHealth,
      externalTools,
    ] = await Promise.all([
      access(path.join(workspaceRoot, 'AGENTS.md'))
        .then(() => true)
        .catch(() => false),
      inspectSetupGuardFiles(workspaceRoot),
      gitClient.isRepository(),
      hasGithubWorkflow(workspaceRoot),
      hasDetectableCi(workspaceRoot),
      access(path.join(workspaceRoot, '.github', 'workflows', 'release-please.yml'))
        .then(() => true)
        .catch(() => false),
      access(path.join(workspaceRoot, 'release-please-config.json'))
        .then(() => true)
        .catch(() => false),
      hasWorkspaceQualityBaseline(workspaceRoot),
      hasLefthookConfig(workspaceRoot),
      hasDependabotConfig(workspaceRoot),
      inspectWorkspaceDocHealth(workspaceRoot),
      detectExternalTools(),
    ]);
    const hasReleaseGuard = releaseWorkflowExists || releaseConfigExists;

    const locale: 'en' | 'fr' = getLocale() === 'fr' ? 'fr' : 'en';
    const pendingAgentsRuleCount = getPendingRuleCount(trackerState, locale);
    const criticalSecretsCount = summarizeRadarEntries(
      diagnosticsController.getAllEntries(),
    ).critical;

    const commonInput = {
      locale,
      hasRemoteOrigin: false,
      hasLaunchConfig: setupFiles.hasLaunchConfig,
      hasGithubWorkflow: workflowExists,
      hasDetectableCiScripts: detectableCi,
      hasReleaseGuard,
      isEnvIgnored: setupFiles.isEnvIgnored,
      hasAgentsMd: agentsExists,
      pendingAgentsRuleCount,
      hasWorkspaceQuality: hasQualityBaseline,
      hasLefthookConfig: hasLefthook,
      hasDependabotConfig: hasDependabot,
      criticalSecretsCount,
      hasEditorConfig: setupFiles.hasEditorConfig,
      hasGitignore: setupFiles.hasGitignore,
      hasVscodeSettings: setupFiles.hasVscodeSettings,
      hasVscodeExtensions: setupFiles.hasVscodeExtensions,
      hasLefthookBinary: externalTools.lefthook,
      hasGitleaksBinary: externalTools.gitleaks,
      hasGhBinary: externalTools.gh,
      lefthookInstallCommand: externalTools.installCommands.lefthook,
      gitleaksInstallCommand: externalTools.installCommands.gitleaks,
      ghInstallCommand: externalTools.installCommands.gh,
      docHealth,
      criticalFilesThreshold: currentConfig.blastRadius.criticalFiles,
      criticalDeletedThreshold: currentConfig.blastRadius.criticalDeletedLines,
    };

    if (!isGitRepo) {
      return buildDashboardState({
        ...commonInput,
        isGitRepo: false,
        latestSnapshot: null,
        blastRadius: null,
      });
    }

    const [snapshots, blastRadius, remoteExists] = await Promise.all([
      snapshotManager.listSnapshots(),
      analyzeBlastRadius(gitClient, currentConfig),
      gitClient.hasRemoteOrigin(),
    ]);

    return buildDashboardState({
      ...commonInput,
      isGitRepo: true,
      hasRemoteOrigin: remoteExists,
      latestSnapshot: snapshots[0] ?? null,
      blastRadius,
    });
  });

  const radarViewProvider = new RadarViewProvider(workspaceRoot, () =>
    diagnosticsController.getAllEntries(),
  );

  const radarTreeView = vscode.window.createTreeView('vibeguard.radarView', {
    treeDataProvider: radarViewProvider,
    showCollapseAll: true,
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
  };

  const refreshCockpitViews = (): void => {
    void dashboardViewProvider.refresh();
    radarViewProvider.refresh();
    void updateViewMetadata();
  };

  context.subscriptions.push(
    dashboardViewProvider,
    radarViewProvider,
    radarTreeView,
    vscode.window.registerWebviewViewProvider('vibeguard.dashboardView', dashboardViewProvider, {
      webviewOptions: { retainContextWhenHidden: true },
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
    const key = document.uri.toString();
    const existingTimer = radarDebounceTimers.get(key);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }
    const delay = Math.max(50, currentConfig.radarDebounceMs);
    const timer = setTimeout(() => {
      radarDebounceTimers.delete(key);
      void runRadarForDocument(document, options);
    }, delay);
    radarDebounceTimers.set(key, timer);
  };

  const refreshBlastRadius = async (): Promise<void> => {
    try {
      const isRepo = await gitClient.isRepository();
      if (!isRepo) {
        lastNotifiedBlastLevel = 'safe';
        wasWorkingTreeDirty = false;
        statusBar.showUninitialized();
        refreshCockpitViews();
        return;
      }

      const report = await analyzeBlastRadius(gitClient, currentConfig);
      statusBar.updateBlastRadius(report);
      refreshCockpitViews();

      if (currentConfig.autoSnapshot.enabled) {
        if (report.changedFiles === 0) {
          wasWorkingTreeDirty = false;
        } else {
          const now = Date.now();
          const isWarningOrCritical = report.level === 'warning' || report.level === 'critical';
          const cooldownElapsed = now - lastAutoSnapshotAt >= currentConfig.autoSnapshot.cooldownMs;
          const shouldAutoSnap = !wasWorkingTreeDirty || (isWarningOrCritical && cooldownElapsed);
          wasWorkingTreeDirty = true;

          if (shouldAutoSnap) {
            const autoSnap = await snapshotManager.createSnapshot('auto');
            if (autoSnap) {
              lastAutoSnapshotAt = now;
              outputChannel?.appendLine(`Auto-snapshot created: ${autoSnap.ref}`);
              await snapshotManager.pruneAutoSnapshots(currentConfig.autoSnapshot.maxRetained);
              refreshCockpitViews();
            }
          }
        }
      }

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

      if (report.level === 'critical' && lastNotifiedBlastLevel !== 'critical') {
        lastNotifiedBlastLevel = 'critical';
        const createBtn = t('notify.action.createSnapshot');
        const rollbackBtn = t('notify.action.rollback');
        const choice = await vscode.window.showWarningMessage(
          t('notify.blastCritical', {
            files: report.changedFiles,
            deleted: report.deletedLines,
          }),
          createBtn,
          rollbackBtn,
        );
        if (choice === createBtn) {
          await vscode.commands.executeCommand('vibeguard.createSnapshot');
        } else if (choice === rollbackBtn) {
          await vscode.commands.executeCommand('vibeguard.rollbackSnapshot');
        }
      } else if (report.level !== 'critical') {
        lastNotifiedBlastLevel = report.level;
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
      const result = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: t('notify.scan.progress'),
          cancellable: false,
        },
        async () => {
          const relFiles = await collectWorkspaceRadarFiles(workspaceRoot);
          const openDocsByPath = new Map<string, vscode.TextDocument>();
          for (const doc of vscode.workspace.textDocuments) {
            if (doc.uri.scheme === 'file') {
              openDocsByPath.set(path.normalize(doc.uri.fsPath), doc);
            }
          }

          const scannedKeys = new Set<string>();
          let totalFindings = 0;

          for (const relPath of relFiles) {
            const fullPath = path.normalize(path.join(workspaceRoot, relPath));
            const fileUri = vscode.Uri.file(fullPath);
            scannedKeys.add(fileUri.toString());

            try {
              const openDoc = openDocsByPath.get(fullPath);
              const content = openDoc ? openDoc.getText() : await readFile(fullPath, 'utf8');
              const findings = await analyzeDocument(relPath, content);
              diagnosticsController.updateDiagnostics(fileUri, findings);
              totalFindings += findings.length;
            } catch (error: unknown) {
              outputChannel?.appendLine(
                `VibeGuard workspace scan error (${relPath}): ${String(error)}`,
              );
            }
          }

          // Clear stale diagnostics for deleted or newly-ignored files
          for (const entry of diagnosticsController.getAllEntries()) {
            if (!scannedKeys.has(entry.uri.toString())) {
              diagnosticsController.updateDiagnostics(entry.uri, []);
            }
          }

          return { totalFindings, fileCount: relFiles.length };
        },
      );

      void vscode.window.showInformationMessage(
        result.totalFindings === 0
          ? t('notify.scan.workspaceClean', { files: result.fileCount })
          : t('notify.scan.workspaceFound', {
              count: result.totalFindings,
              files: result.fileCount,
            }),
      );
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.refreshCockpit', async () => {
      await refreshBlastRadius();
      refreshCockpitViews();
    }),
    vscode.commands.registerCommand('vibeguard.openSettings', async () => {
      await vscode.commands.executeCommand('workbench.action.openSettings', 'vibeguard.');
    }),
    vscode.commands.registerCommand('vibeguard.openDoc', async (docName?: string) => {
      const allowedDocs = new Set<TrackedDocFileName>([
        'PRD.md',
        'ARCHITECTURE.md',
        'README.md',
        'AGENTS.md',
      ]);
      const targetName =
        docName && allowedDocs.has(docName as TrackedDocFileName) ? docName : 'PRD.md';
      const targetPath = path.join(workspaceRoot, targetName);
      try {
        await access(targetPath);
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(targetPath));
        await vscode.window.showTextDocument(doc, { preview: false });
      } catch {
        void vscode.window.showInformationMessage(t('doc.notFound', { file: targetName }));
      }
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('vibeguard.installCliTool', async (toolName?: string) => {
      if (toolName !== 'lefthook' && toolName !== 'gitleaks' && toolName !== 'gh') {
        return;
      }
      const tools = await detectExternalTools();
      const command = tools.installCommands[toolName];
      if (command.startsWith('https://')) {
        await vscode.env.openExternal(vscode.Uri.parse(command));
        return;
      }
      runInVibeGuardTerminal(workspaceRoot, command);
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
          const authBtn = 'gh auth login';
          const picked = await vscode.window.showErrorMessage(t('github.repo.noAuth'), authBtn);
          if (picked === authBtn) {
            runInVibeGuardTerminal(workspaceRoot, 'gh auth login');
          }
          return;
        }

        let repoUrl = '';
        let securityTransport: GithubApiTransport | null = null;
        if (strategy === 'gh-cli') {
          securityTransport = createGhCliTransport(workspaceRoot);
          const visibilityFlag = visibilityPick.isPrivate ? '--private' : '--public';
          try {
            const { stdout } = await execFileAsync(
              'gh',
              ['repo', 'create', slug, visibilityFlag, '--source=.', '--remote=origin', '--push'],
              { cwd: workspaceRoot, timeout: 30_000 },
            );
            const urlMatch = /https:\/\/github\.com\/[^\s]+/.exec(stdout);
            repoUrl = urlMatch ? urlMatch[0] : `https://github.com/${slug}`;
          } catch (createErr: unknown) {
            const errMsg = createErr instanceof Error ? createErr.message : String(createErr);
            if (!isGithubEmailPrivacyError(errMsg)) {
              throw createErr;
            }
            const recovered = await tryRecoverGh007Push(workspaceRoot, securityTransport);
            if (!recovered) {
              return;
            }
            repoUrl = (await gitClient.getRemoteOriginUrl()) ?? `https://github.com/${slug}`;
          }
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
          securityTransport = createFetchGithubTransport(ideSession.accessToken);
          const pushRes = await gitClient.addRemoteAndPush(payload.clone_url, 'main');
          if (!pushRes.ok) {
            const pushErr = pushRes.stderr || pushRes.errorMessage || 'git push failed';
            if (!isGithubEmailPrivacyError(pushErr)) {
              throw new Error(pushErr);
            }
            const recovered = await tryRecoverGh007Push(workspaceRoot, securityTransport);
            if (!recovered) {
              return;
            }
          }
          repoUrl = payload.html_url ?? payload.clone_url;
        }

        // Automatically configure native GitHub security + Dependabot after repo creation
        if (securityTransport) {
          const detectedStacks = await detectWorkspaceStacks(workspaceRoot);
          await writeDependabotConfig(workspaceRoot, detectedStacks.all, false);
          const remoteUrl = (await gitClient.getRemoteOriginUrl()) ?? repoUrl;
          const target: GithubRepoTarget | null = parseGithubOwnerRepo(remoteUrl);
          if (target) {
            const secReport = await configureGithubRepoSecurity(target, securityTransport);
            for (const item of secReport.results) {
              outputChannel?.appendLine(
                `GitHub Security [${target.owner}/${target.repo}] ${item.feature}: ${item.status} (${item.detail})`,
              );
            }
          }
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
    vscode.commands.registerCommand('vibeguard.syncAgentsMd', async () => {
      try {
        const agentsPath = path.join(workspaceRoot, 'AGENTS.md');
        const pkgPath = path.join(workspaceRoot, 'package.json');

        const [existingContent, pkgContent, stacks] = await Promise.all([
          readFile(agentsPath, 'utf8').catch(() => null),
          readFile(pkgPath, 'utf8').catch(() => null),
          detectWorkspaceStacks(workspaceRoot),
        ]);

        const locale: 'en' | 'fr' = getLocale() === 'fr' ? 'fr' : 'en';
        const projectContext = buildPolyglotProjectContext(
          stacks,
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
      await persistTrackerState(createInitialTrackerState());
      refreshCockpitViews();
      void vscode.window.showInformationMessage(t('agents.tracker.resetDone'));
    }),
    vscode.commands.registerCommand('vibeguard.initWorkspaceQuality', async () => {
      try {
        const detected = await detectWorkspaceStacks(workspaceRoot);
        const result = await applyWorkspaceQualityBaseline(workspaceRoot, detected.all);
        for (const warning of result.warnings) {
          outputChannel?.appendLine(`VibeGuard quality notice: ${warning}`);
        }
        refreshCockpitViews();
        scheduleBlastRefresh();

        if (result.touchedFiles.length === 0 && result.warnings.length === 0) {
          void vscode.window.showInformationMessage(t('quality.alreadyConfigured'));
          return;
        }

        const stackNames = detected.all.map((s) => s.displayName).join(', ');
        if (result.warnings.length > 0) {
          void vscode.window.showWarningMessage(
            t('quality.withWarnings', { warnings: result.warnings.join(' · ') }),
          );
        } else {
          void vscode.window.showInformationMessage(
            t('quality.created', {
              stacks: stackNames,
              files: result.touchedFiles.join(', '),
            }),
          );
        }
      } catch (error: unknown) {
        void vscode.window.showErrorMessage(t('quality.failed', { error: String(error) }));
      }
    }),
    vscode.commands.registerCommand('vibeguard.initLefthook', async () => {
      try {
        const isRepo = await gitClient.isRepository();
        if (!isRepo) {
          void vscode.window.showWarningMessage(t('hooks.needGit'));
          return;
        }

        const [detected, tools] = await Promise.all([
          detectWorkspaceStacks(workspaceRoot),
          detectExternalTools(),
        ]);

        let writeResult = await writeLefthookConfig(workspaceRoot, detected.all, false);
        if (writeResult.alreadyExists) {
          const confirmBtn = t('hooks.overwriteButton');
          const choice = await vscode.window.showWarningMessage(
            t('hooks.overwriteConfirm'),
            { modal: true },
            confirmBtn,
          );
          if (choice !== confirmBtn) {
            return;
          }
          writeResult = await writeLefthookConfig(workspaceRoot, detected.all, true);
        }

        if (!writeResult.written) {
          return;
        }

        if (tools.lefthook) {
          const installRes = await installLefthookHooks(workspaceRoot);
          if (!installRes.installed) {
            outputChannel?.appendLine(`Lefthook install warning: ${installRes.errorMessage ?? ''}`);
          }
        }

        refreshCockpitViews();
        const missing: string[] = [];
        const installCmds: string[] = [];
        if (!tools.lefthook) {
          missing.push('lefthook');
          installCmds.push(tools.installCommands.lefthook);
        }
        if (!tools.gitleaks) {
          missing.push('gitleaks');
          installCmds.push(tools.installCommands.gitleaks);
        }

        if (missing.length > 0) {
          const terminalBtn =
            getLocale() === 'fr' ? 'Installer dans le terminal' : 'Install in terminal';
          const copyBtn = t('hooks.copyInstallCmd');
          const picked = await vscode.window.showWarningMessage(
            t('hooks.missingTools', { tools: missing.join(', ') }),
            terminalBtn,
            copyBtn,
          );
          if (picked === terminalBtn) {
            const runnable = installCmds.filter((cmd) => !cmd.startsWith('https://'));
            if (runnable.length > 0) {
              runInVibeGuardTerminal(workspaceRoot, runnable.join(' && '));
            } else {
              await vscode.env.openExternal(vscode.Uri.parse(installCmds[0]));
            }
          } else if (picked === copyBtn) {
            await vscode.env.clipboard.writeText(installCmds.join(' && '));
            void vscode.window.showInformationMessage(t('hooks.installCmdCopied'));
          }
        } else {
          void vscode.window.showInformationMessage(
            t('hooks.installed', {
              stacks: detected.all.map((s) => s.displayName).join(', '),
            }),
          );
        }
      } catch (error: unknown) {
        void vscode.window.showErrorMessage(t('hooks.failed', { error: String(error) }));
      }
    }),
    vscode.commands.registerCommand('vibeguard.configureGithubSecurity', async () => {
      try {
        const isRepo = await gitClient.isRepository();
        const remoteUrl = isRepo ? await gitClient.getRemoteOriginUrl() : null;
        const target = remoteUrl ? parseGithubOwnerRepo(remoteUrl) : null;
        if (!isRepo || !target) {
          void vscode.window.showWarningMessage(t('github.security.needGitRemote'));
          return;
        }

        const detected = await detectWorkspaceStacks(workspaceRoot);
        await writeDependabotConfig(workspaceRoot, detected.all, false);

        let ghAuthenticated = false;
        try {
          await execFileAsync('gh', ['auth', 'status'], { cwd: workspaceRoot, timeout: 10_000 });
          ghAuthenticated = true;
        } catch {
          ghAuthenticated = false;
        }

        let transport: GithubApiTransport | null = null;
        if (ghAuthenticated) {
          transport = createGhCliTransport(workspaceRoot);
        } else {
          try {
            const session = await vscode.authentication.getSession('github', ['repo'], {
              createIfNone: true,
            });
            if (session) {
              transport = createFetchGithubTransport(session.accessToken);
            }
          } catch {
            transport = null;
          }
        }

        if (!transport) {
          const authBtn = 'gh auth login';
          const picked = await vscode.window.showErrorMessage(t('github.security.noAuth'), authBtn);
          if (picked === authBtn) {
            runInVibeGuardTerminal(workspaceRoot, 'gh auth login');
          }
          return;
        }

        const report = await configureGithubRepoSecurity(target, transport);
        for (const item of report.results) {
          outputChannel?.appendLine(
            `GitHub Security [${target.owner}/${target.repo}] ${item.feature}: ${item.status} (${item.detail})`,
          );
        }

        refreshCockpitViews();
        const enabledCount = report.results.filter(
          (r) => r.status === 'enabled' || r.status === 'already-enabled',
        ).length;
        const skippedCount = report.results.filter((r) => r.status === 'skipped-plan-limit').length;
        const summaryMsg = t('github.security.summary', {
          repo: `${target.owner}/${target.repo}`,
          enabled: enabledCount,
          skipped: skippedCount,
        });
        const note = skippedCount > 0 ? t('github.security.privateFreeNote') : '';
        void vscode.window.showInformationMessage(`${summaryMsg}${note}`);
      } catch (error: unknown) {
        void vscode.window.showErrorMessage(t('github.security.failed', { error: String(error) }));
      }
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
          'go.mod',
          'Cargo.toml',
          'composer.json',
          'pubspec.yaml',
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

        const [packageJsonContent, pyprojectContent, cargoToml, pubspecYaml] = await Promise.all([
          readFile(path.join(workspaceRoot, 'package.json'), 'utf8').catch(() => null),
          readFile(path.join(workspaceRoot, 'pyproject.toml'), 'utf8').catch(() => null),
          readFile(path.join(workspaceRoot, 'Cargo.toml'), 'utf8').catch(() => null),
          readFile(path.join(workspaceRoot, 'pubspec.yaml'), 'utf8').catch(() => null),
        ]);

        const profile = detectReleaseProjectProfile(
          existingPaths,
          packageJsonContent,
          pyprojectContent,
          { cargoToml, pubspecYaml },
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

  // Blast Radius file watcher
  const watcher = vscode.workspace.createFileSystemWatcher('**/*');
  const onFileEvent = (uri: vscode.Uri): void => {
    if (!shouldIgnoreUri(uri, workspaceRoot)) {
      scheduleBlastRefresh();
    }
  };
  const onFileDeleted = (uri: vscode.Uri): void => {
    const key = uri.toString();
    const pendingTimer = radarDebounceTimers.get(key);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      radarDebounceTimers.delete(key);
    }
    diagnosticsController.updateDiagnostics(uri, []);
    onFileEvent(uri);
  };
  context.subscriptions.push(
    watcher,
    watcher.onDidChange(onFileEvent),
    watcher.onDidCreate(onFileEvent),
    watcher.onDidDelete(onFileDeleted),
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
      for (const timer of radarDebounceTimers.values()) {
        clearTimeout(timer);
      }
      radarDebounceTimers.clear();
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

/**
 * Attempts to recover from a GitHub GH007 private-email push rejection by
 * switching the local Git email to the user's GitHub noreply address,
 * re-authoring a single initial commit, and retrying the push.
 */
async function tryRecoverGh007Push(
  workspaceRoot: string,
  transport: GithubApiTransport,
): Promise<boolean> {
  let noreplyEmail: string | null = null;
  try {
    const userRes = await transport.request('GET', '/user');
    if (userRes.ok) {
      const parsed = JSON.parse(userRes.bodyText) as { id?: unknown; login?: unknown };
      if (
        (typeof parsed.id === 'number' || typeof parsed.id === 'string') &&
        typeof parsed.login === 'string' &&
        parsed.login.trim().length > 0
      ) {
        noreplyEmail = buildGithubNoreplyEmail(parsed.id, parsed.login);
      }
    }
  } catch {
    noreplyEmail = null;
  }

  let commitCount = 0;
  try {
    const { stdout } = await execFileAsync('git', ['rev-list', '--count', 'HEAD'], {
      cwd: workspaceRoot,
      timeout: 5_000,
    });
    commitCount = Number.parseInt(stdout.trim(), 10) || 0;
  } catch {
    commitCount = 0;
  }

  if (!noreplyEmail || commitCount !== 1) {
    void vscode.window.showWarningMessage(t('github.repo.emailPrivacyManual'));
    return false;
  }

  const fixBtn = t('github.repo.emailPrivacyFixBtn');
  const choice = await vscode.window.showWarningMessage(
    t('github.repo.emailPrivacyPrompt', { email: noreplyEmail }),
    { modal: true },
    fixBtn,
  );
  if (choice !== fixBtn) {
    return false;
  }

  await execFileAsync('git', ['config', 'user.email', noreplyEmail], {
    cwd: workspaceRoot,
    timeout: 5_000,
  });
  await execFileAsync('git', ['commit', '--amend', '--reset-author', '--no-edit'], {
    cwd: workspaceRoot,
    timeout: 10_000,
  });
  await execFileAsync('git', ['push', '-u', 'origin', 'HEAD'], {
    cwd: workspaceRoot,
    timeout: 30_000,
  });
  return true;
}
