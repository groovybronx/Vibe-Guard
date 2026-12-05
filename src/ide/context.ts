import * as path from 'node:path';
import * as vscode from 'vscode';
import { createInitialTrackerState, type RuleTrackerState } from '../core/agents/ruleTracker';
import { isIgnoredPath } from '../core/git/blastRadius';
import type { GitClient } from '../core/git/gitClient';
import type { SnapshotManager } from '../core/git/snapshotManager';
import type { VibeGuardConfig } from '../core/types';
import { IGNORED_DIRECTORIES } from './config';
import type { DiagnosticsController } from './ui/diagnostics';

export const RULE_TRACKER_STATE_KEY = 'vibeguard.ruleTrackerState';
const VIBEGUARD_TERMINAL_NAME = 'VibeGuard';

export interface IdeRuntimeContext {
  readonly workspaceRoot: string;
  readonly workspaceState: vscode.Memento;
  readonly outputChannel: vscode.OutputChannel;
  readonly gitClient: GitClient;
  readonly snapshotManager: SnapshotManager;
  readonly diagnosticsController: DiagnosticsController;
  readonly getConfig: () => VibeGuardConfig;
  readonly getTrackerState: () => RuleTrackerState;
  readonly persistTrackerState: (nextState: RuleTrackerState) => Promise<void>;
  readonly clearSavedRadarSignatures: () => void;
  readonly refreshCockpitViews: () => void;
  readonly refreshBlastRadius: () => Promise<void>;
  readonly scheduleBlastRefresh: () => void;
}

/**
 * Opens or reuses the dedicated VibeGuard integrated terminal and runs a command.
 */
export function runInVibeGuardTerminal(workspaceRoot: string, command: string): void {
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

/**
 * Reads and validates persisted rule tracker state from VS Code workspace memento.
 */
export function readSafeTrackerState(workspaceState: vscode.Memento): RuleTrackerState {
  const raw = workspaceState.get<Partial<RuleTrackerState> | null | undefined>(
    RULE_TRACKER_STATE_KEY,
  );
  if (
    raw &&
    typeof raw === 'object' &&
    raw.version === 1 &&
    typeof raw.occurrences === 'object' &&
    raw.occurrences !== null
  ) {
    return {
      version: 1,
      occurrences: raw.occurrences,
      syncedRuleIds: Array.isArray(raw.syncedRuleIds) ? raw.syncedRuleIds : [],
    };
  }
  return createInitialTrackerState();
}

/**
 * Converts a VS Code file URI into a normalized workspace-relative POSIX path.
 */
export function toWorkspaceRelativePath(uri: vscode.Uri, workspaceRoot: string): string {
  const relative = path.relative(workspaceRoot, uri.fsPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return uri.fsPath.replace(/\\/g, '/');
  }
  return relative.replace(/\\/g, '/');
}

/**
 * Returns true if the URI falls outside the workspace or inside an ignored build/dependency path.
 */
export function shouldIgnoreUri(uri: vscode.Uri, workspaceRoot: string): boolean {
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
