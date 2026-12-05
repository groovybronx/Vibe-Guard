import * as path from 'node:path';
import * as vscode from 'vscode';
import { getPendingRuleCount, type RuleTrackerState } from '../core/agents/ruleTracker';
import { inspectWorkspaceReleaseSetup } from '../core/cockpit/cockpitService';
import { inspectWorkspaceDocHealth } from '../core/docs/docHealth';
import { fileExists } from '../core/fs/fsHelpers';
import { analyzeBlastRadius } from '../core/git/blastRadius';
import { GitClient } from '../core/git/gitClient';
import { SnapshotManager } from '../core/git/snapshotManager';
import { hasDependabotConfig } from '../core/github/githubSecurity';
import { getLocale, resolveLocale, setLocale, t } from '../core/i18n';
import { hasDetectableCi, hasGithubWorkflow } from '../core/setup/githubWorkflow';
import { detectExternalTools, hasLefthookConfig } from '../core/setup/hooksGuard';
import { inspectSetupGuardFiles } from '../core/setup/setupGuard';
import { hasWorkspaceQualityBaseline } from '../core/setup/workspaceQuality';
import type { VibeGuardConfig } from '../core/types';
import { registerGitCommands } from './commands/gitCommands';
import { registerGithubCommands } from './commands/githubCommands';
import { registerRadarAgentsCommands } from './commands/radarAgentsCommands';
import { registerSetupCommands } from './commands/setupCommands';
import { getConfig, onConfigChange } from './config';
import { type IdeRuntimeContext, readSafeTrackerState, RULE_TRACKER_STATE_KEY } from './context';
import { buildDashboardState } from './ui/dashboardModel';
import { DashboardViewProvider } from './ui/dashboardViewProvider';
import { DiagnosticsController } from './ui/diagnostics';
import { RadarViewProvider, summarizeRadarEntries } from './ui/radarViewProvider';
import { StatusBarController } from './ui/statusBar';
import { BlastRadiusWatcherController } from './watchers/blastRadiusWatcher';
import { RadarWatcherController } from './watchers/radarWatcher';

/**
 * Activates the VibeGuard extension (Git safety net, Blast Radius, local Radar, and Cockpit).
 */
export function activate(context: vscode.ExtensionContext): void {
  const outputChannel = vscode.window.createOutputChannel('VibeGuard');
  context.subscriptions.push(outputChannel);

  let currentConfig: VibeGuardConfig = getConfig();
  setLocale(resolveLocale(currentConfig.language, vscode.env.language));

  const statusBar = new StatusBarController();
  const diagnosticsController = new DiagnosticsController();
  context.subscriptions.push(
    statusBar,
    diagnosticsController,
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

  const persistTrackerState = async (nextState: RuleTrackerState): Promise<void> => {
    trackerState = nextState;
    try {
      await context.workspaceState.update(RULE_TRACKER_STATE_KEY, trackerState);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      outputChannel.appendLine(`VibeGuard tracker persist error: ${message}`);
    }
  };

  const dashboardViewProvider = new DashboardViewProvider(async () => {
    const [
      agentsExists,
      setupFiles,
      isGitRepo,
      workflowExists,
      detectableCi,
      releaseSetup,
      hasQualityBaseline,
      hasLefthook,
      hasDependabot,
      docHealth,
      externalTools,
    ] = await Promise.all([
      fileExists(path.join(workspaceRoot, 'AGENTS.md')),
      inspectSetupGuardFiles(workspaceRoot),
      gitClient.isRepository(),
      hasGithubWorkflow(workspaceRoot),
      hasDetectableCi(workspaceRoot),
      inspectWorkspaceReleaseSetup(workspaceRoot),
      hasWorkspaceQualityBaseline(workspaceRoot),
      hasLefthookConfig(workspaceRoot),
      hasDependabotConfig(workspaceRoot),
      inspectWorkspaceDocHealth(workspaceRoot),
      detectExternalTools(),
    ]);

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
      hasReleaseGuard: releaseSetup.isConfigured,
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

  const updateViewMetadata = (): void => {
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
    updateViewMetadata();
  };

  const radarWatcher = new RadarWatcherController({
    workspaceRoot,
    outputChannel,
    diagnosticsController,
    getConfig: () => currentConfig,
    getTrackerState: () => trackerState,
    persistTrackerState,
    refreshCockpitViews,
  });

  const blastRadiusWatcher = new BlastRadiusWatcherController({
    workspaceRoot,
    outputChannel,
    gitClient,
    snapshotManager,
    statusBar,
    getConfig: () => currentConfig,
    refreshCockpitViews,
    onUriDeleted: (uri) => {
      radarWatcher.cancelAndClearUri(uri);
    },
  });

  const runtimeContext: IdeRuntimeContext = {
    workspaceRoot,
    workspaceState: context.workspaceState,
    outputChannel,
    gitClient,
    snapshotManager,
    diagnosticsController,
    getConfig: () => currentConfig,
    getTrackerState: () => trackerState,
    persistTrackerState,
    clearSavedRadarSignatures: () => {
      radarWatcher.clearSavedSignatures();
    },
    refreshCockpitViews,
    refreshBlastRadius: () => blastRadiusWatcher.refreshBlastRadius(),
    scheduleBlastRefresh: () => {
      blastRadiusWatcher.scheduleRefresh();
    },
  };

  context.subscriptions.push(
    dashboardViewProvider,
    radarViewProvider,
    radarTreeView,
    radarWatcher,
    blastRadiusWatcher,
    vscode.window.registerWebviewViewProvider('vibeguard.dashboardView', dashboardViewProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    diagnosticsController.onDidChangeDiagnostics(() => {
      refreshCockpitViews();
    }),
    ...registerGitCommands(runtimeContext),
    ...registerSetupCommands(runtimeContext),
    ...registerGithubCommands(runtimeContext),
    ...registerRadarAgentsCommands(runtimeContext),
    onConfigChange((updatedConfig) => {
      currentConfig = updatedConfig;
      const nextLocale = resolveLocale(updatedConfig.language, vscode.env.language);
      setLocale(nextLocale);

      statusBar.refreshLabels();
      refreshCockpitViews();
      blastRadiusWatcher.scheduleRefresh();

      for (const document of vscode.workspace.textDocuments) {
        void radarWatcher.runRadarForDocument(document);
      }
    }),
  );

  updateViewMetadata();
  outputChannel.appendLine(
    `VibeGuard activated for workspace: ${workspaceRoot} (locale=${getLocale()})`,
  );
  void blastRadiusWatcher.refreshBlastRadius();
  if (vscode.window.activeTextEditor) {
    void radarWatcher.runRadarForDocument(vscode.window.activeTextEditor.document);
  }
}

/**
 * Deactivates the VibeGuard extension. All disposables (including outputChannel)
 * are automatically released by VS Code via `context.subscriptions`.
 */
export function deactivate(): void {
  // No-op: resources are owned and disposed via context.subscriptions.
}
