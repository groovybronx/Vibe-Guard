import * as vscode from 'vscode';
import { recordOccurrence, type RuleTrackerState } from '../../core/agents/ruleTracker';
import { analyzeDocument, isSupportedRadarFile } from '../../core/radar/analyzer';
import type { VibeGuardConfig } from '../../core/types';
import { shouldIgnoreUri, toWorkspaceRelativePath } from '../context';
import type { DiagnosticsController } from '../ui/diagnostics';

export interface RadarWatcherDependencies {
  readonly workspaceRoot: string;
  readonly outputChannel: vscode.OutputChannel;
  readonly diagnosticsController: DiagnosticsController;
  readonly getConfig: () => VibeGuardConfig;
  readonly getTrackerState: () => RuleTrackerState;
  readonly persistTrackerState: (nextState: RuleTrackerState) => Promise<void>;
  readonly refreshCockpitViews: () => void;
}

/**
 * Manages live Radar scanning on open/save and cleans up debounce timers & diagnostics
 * on document close or file deletion.
 */
export class RadarWatcherController implements vscode.Disposable {
  private readonly deps: RadarWatcherDependencies;
  private readonly radarDebounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly lastSavedRadarSignatureByFile = new Map<string, string>();
  private readonly disposables: vscode.Disposable[] = [];

  public constructor(deps: RadarWatcherDependencies) {
    this.deps = deps;

    this.disposables.push(
      vscode.workspace.onDidSaveTextDocument((document) => {
        this.scheduleRadarScan(document, { recordTracker: true });
      }),
      vscode.workspace.onDidOpenTextDocument((document) => {
        void this.runRadarForDocument(document);
      }),
      vscode.workspace.onDidCloseTextDocument((document) => {
        if (document.uri.scheme === 'file') {
          this.cancelAndClearUri(document.uri);
        }
      }),
    );
  }

  public async runRadarForDocument(
    document: vscode.TextDocument,
    options: { recordTracker?: boolean } = {},
  ): Promise<number> {
    try {
      if (document.uri.scheme !== 'file') {
        return 0;
      }
      if (shouldIgnoreUri(document.uri, this.deps.workspaceRoot)) {
        this.deps.diagnosticsController.updateDiagnostics(document.uri, []);
        return 0;
      }
      const relPath = toWorkspaceRelativePath(document.uri, this.deps.workspaceRoot);
      if (!isSupportedRadarFile(relPath)) {
        return 0;
      }

      const findings = await analyzeDocument(relPath, document.getText(), undefined, {
        onRuleError: ({ filePath, error }) => {
          this.deps.outputChannel.appendLine(
            `VibeGuard radar rule error (${filePath}): ${error.message}`,
          );
        },
      });
      this.deps.diagnosticsController.updateDiagnostics(document.uri, findings);

      if (options.recordTracker) {
        const uniqueRuleIds = Array.from(new Set(findings.map((f) => f.ruleId))).sort();
        const signature = uniqueRuleIds.join('|');
        const prevSignature = this.lastSavedRadarSignatureByFile.get(relPath);
        this.lastSavedRadarSignatureByFile.set(relPath, signature);

        if (uniqueRuleIds.length > 0 && signature !== prevSignature) {
          let nextState = this.deps.getTrackerState();
          for (const ruleId of uniqueRuleIds) {
            nextState = recordOccurrence(nextState, { kind: 'radar', ruleId });
          }
          await this.deps.persistTrackerState(nextState);
          this.deps.refreshCockpitViews();
        }
      }

      return findings.length;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.deps.outputChannel.appendLine(`VibeGuard radar error: ${message}`);
      return 0;
    }
  }

  public scheduleRadarScan(
    document: vscode.TextDocument,
    options: { recordTracker?: boolean } = {},
  ): void {
    if (document.uri.scheme !== 'file' || shouldIgnoreUri(document.uri, this.deps.workspaceRoot)) {
      return;
    }
    const key = document.uri.toString();
    const existingTimer = this.radarDebounceTimers.get(key);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }
    const delay = Math.max(50, this.deps.getConfig().radarDebounceMs);
    const timer = setTimeout(() => {
      this.radarDebounceTimers.delete(key);
      void this.runRadarForDocument(document, options);
    }, delay);
    this.radarDebounceTimers.set(key, timer);
  }

  public cancelAndClearUri(uri: vscode.Uri): void {
    const key = uri.toString();
    const pendingTimer = this.radarDebounceTimers.get(key);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      this.radarDebounceTimers.delete(key);
    }
    this.deps.diagnosticsController.updateDiagnostics(uri, []);
  }

  public clearSavedSignatures(): void {
    this.lastSavedRadarSignatureByFile.clear();
  }

  public dispose(): void {
    for (const timer of this.radarDebounceTimers.values()) {
      clearTimeout(timer);
    }
    this.radarDebounceTimers.clear();
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.disposables.length = 0;
  }
}
