import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { TerminalFailure } from '../debug/terminalMonitor';
import { getLocale, t } from '../i18n';
import type { BlastRadiusReport, SnapshotMeta } from '../types';
import type { StoredDiagnosticEntry } from './diagnostics';
import {
  buildManualPreflightItems,
  evaluateAutoPreflightChecks,
  type PreflightStateMap,
} from './preflight';

export const PREFLIGHT_STATE_KEY = 'vibeguard.preflight.manualState';

export interface CockpitStateSnapshot {
  isGitRepo: boolean;
  hasRemoteOrigin: boolean;
  hasLaunchConfig: boolean;
  hasGithubWorkflow: boolean;
  hasDetectableCiScripts: boolean;
  latestSnapshot: SnapshotMeta | null;
  blastRadius: BlastRadiusReport | null;
  diagnosticEntries: StoredDiagnosticEntry[];
  lastTerminalFailure: TerminalFailure | null;
  hasAgentsMd: boolean;
  pendingAgentsRuleCount: number;
}

export type CockpitNode =
  | { kind: 'section'; id: 'status' | 'radar' | 'preflight'; label: string; description?: string }
  | {
      kind: 'action';
      id: string;
      label: string;
      description?: string;
      tooltip?: string;
      icon: string;
      command: string;
      arguments?: unknown[];
    }
  | {
      kind: 'info';
      id: string;
      label: string;
      description?: string;
      tooltip?: string;
      icon: string;
      iconColor?: string;
    }
  | {
      kind: 'radarFile';
      filePath: string;
      uri: vscode.Uri;
      entries: StoredDiagnosticEntry[];
    }
  | {
      kind: 'radarAlert';
      entry: StoredDiagnosticEntry;
    };

/**
 * TreeDataProvider for the VibeGuard Cockpit sidebar (`vibeguard.cockpit`).
 * Displays 3 collapsible sections: Project Status, Radar Alerts, and Pre-flight Checklist.
 */
export class CockpitProvider implements vscode.TreeDataProvider<CockpitNode>, vscode.Disposable {
  private readonly changeEmitter = new vscode.EventEmitter<CockpitNode | undefined | void>();
  public readonly onDidChangeTreeData = this.changeEmitter.event;

  private readonly workspaceRoot: string;
  private readonly workspaceState: vscode.Memento;
  private readonly loadState: () => Promise<CockpitStateSnapshot>;

  public constructor(
    workspaceRoot: string,
    workspaceState: vscode.Memento,
    loadState: () => Promise<CockpitStateSnapshot>,
  ) {
    this.workspaceRoot = workspaceRoot;
    this.workspaceState = workspaceState;
    this.loadState = loadState;
  }

  public refresh(): void {
    this.changeEmitter.fire();
  }

  public getTreeItem(element: CockpitNode): vscode.TreeItem {
    if (element.kind === 'section') {
      const item = new vscode.TreeItem(element.label, vscode.TreeItemCollapsibleState.Expanded);
      item.id = `vibeguard-section-${element.id}`;
      item.description = element.description;
      return item;
    }

    if (element.kind === 'action') {
      const item = new vscode.TreeItem(element.label, vscode.TreeItemCollapsibleState.None);
      item.id = `vibeguard-action-${element.id}`;
      item.description = element.description;
      item.tooltip = element.tooltip;
      item.iconPath = new vscode.ThemeIcon(element.icon);
      item.command = {
        command: element.command,
        title: element.label,
        arguments: element.arguments,
      };
      return item;
    }

    if (element.kind === 'info') {
      const item = new vscode.TreeItem(element.label, vscode.TreeItemCollapsibleState.None);
      item.id = `vibeguard-info-${element.id}`;
      item.description = element.description;
      item.tooltip = element.tooltip;
      item.iconPath = element.iconColor
        ? new vscode.ThemeIcon(element.icon, new vscode.ThemeColor(element.iconColor))
        : new vscode.ThemeIcon(element.icon);
      return item;
    }

    if (element.kind === 'radarFile') {
      const item = new vscode.TreeItem(element.filePath, vscode.TreeItemCollapsibleState.Expanded);
      item.description = t('cockpit.radar.fileDesc', { count: element.entries.length });
      item.iconPath = vscode.ThemeIcon.File;
      item.resourceUri = element.uri;
      return item;
    }

    // element.kind === 'radarAlert'
    const { finding, uri, diagnostic } = element.entry;
    const lineNum = finding.range.start.line + 1;
    const item = new vscode.TreeItem(
      `L${lineNum} · ${finding.ruleId}`,
      vscode.TreeItemCollapsibleState.None,
    );
    item.description = finding.riskSummary.replace(/^(?:Risque|Risk)\s*:\s*/i, '');
    item.tooltip = `${finding.riskSummary}\n${finding.impactSummary}`;
    item.contextValue = 'vibeguardAlert';
    item.iconPath =
      finding.severity === 'critical'
        ? new vscode.ThemeIcon('error', new vscode.ThemeColor('testing.iconFailed'))
        : new vscode.ThemeIcon('warning', new vscode.ThemeColor('editorWarning.foreground'));
    item.command = {
      command: 'vscode.open',
      title: t('cockpit.radar.openLine'),
      arguments: [uri, { selection: diagnostic.range }],
    };
    return item;
  }

  public async getChildren(element?: CockpitNode): Promise<CockpitNode[]> {
    const state = await this.loadState();

    if (!element) {
      const criticalCount = state.diagnosticEntries.filter(
        (e) => e.finding.severity === 'critical',
      ).length;
      const warningCount = state.diagnosticEntries.length - criticalCount;

      return [
        {
          kind: 'section',
          id: 'status',
          label: t('cockpit.section.status'),
          description: state.isGitRepo
            ? t('cockpit.section.status.gitActive')
            : t('cockpit.section.status.gitInactive'),
        },
        {
          kind: 'section',
          id: 'radar',
          label: t('cockpit.section.radar'),
          description: t('cockpit.section.radar.summary', {
            critical: criticalCount,
            warning: warningCount,
          }),
        },
        {
          kind: 'section',
          id: 'preflight',
          label: t('cockpit.section.preflight'),
        },
      ];
    }

    if (element.kind === 'section') {
      if (element.id === 'status') {
        return this.buildStatusChildren(state);
      }
      if (element.id === 'radar') {
        return this.buildRadarChildren(state.diagnosticEntries);
      }
      return this.buildPreflightChildren(state);
    }

    if (element.kind === 'radarFile') {
      return element.entries.map((entry) => ({ kind: 'radarAlert', entry }));
    }

    return [];
  }

  private buildStatusChildren(state: CockpitStateSnapshot): CockpitNode[] {
    const setupNodes: CockpitNode[] = [];
    if (!state.isGitRepo) {
      setupNodes.push({
        kind: 'action',
        id: 'init-git',
        label: t('cockpit.action.initGit'),
        description: t('cockpit.action.initGit.desc'),
        tooltip: t('cockpit.action.initGit.tooltip'),
        icon: 'repo-create',
        command: 'vibeguard.initGit',
      });
    }
    if (!state.hasLaunchConfig) {
      setupNodes.push({
        kind: 'action',
        id: 'init-debug-config',
        label: t('cockpit.action.initDebug'),
        description: t('cockpit.action.initDebug.desc'),
        tooltip: t('cockpit.action.initDebug.tooltip'),
        icon: 'debug-alt',
        command: 'vibeguard.initDebugConfig',
      });
    }
    if (state.isGitRepo && !state.hasRemoteOrigin) {
      setupNodes.push({
        kind: 'action',
        id: 'init-github-repo',
        label: t('cockpit.action.initGithubRepo'),
        description: t('cockpit.action.initGithubRepo.desc'),
        tooltip: t('cockpit.action.initGithubRepo.tooltip'),
        icon: 'github',
        command: 'vibeguard.initGithubRepo',
      });
    }
    if (state.isGitRepo && !state.hasGithubWorkflow && state.hasDetectableCiScripts) {
      setupNodes.push({
        kind: 'action',
        id: 'init-github-workflow',
        label: t('cockpit.action.initGithubWorkflow'),
        description: t('cockpit.action.initGithubWorkflow.desc'),
        tooltip: t('cockpit.action.initGithubWorkflow.tooltip'),
        icon: 'play-circle',
        command: 'vibeguard.initGithubWorkflow',
      });
    }
    if (!state.hasAgentsMd || state.pendingAgentsRuleCount > 0) {
      setupNodes.push({
        kind: 'action',
        id: 'sync-agents-md',
        label: t('cockpit.action.syncAgents'),
        description: !state.hasAgentsMd
          ? t('cockpit.action.syncAgents.missing')
          : t('cockpit.action.syncAgents.pending', { count: state.pendingAgentsRuleCount }),
        tooltip: t('cockpit.action.syncAgents.tooltip'),
        icon: 'book',
        command: 'vibeguard.syncAgentsMd',
      });
    }

    if (state.lastTerminalFailure) {
      const cmd = state.lastTerminalFailure.command;
      const shortCmd = cmd.length > 36 ? `${cmd.slice(0, 33)}...` : cmd;
      setupNodes.push({
        kind: 'action',
        id: 'package-debug-prompt',
        label: t('cockpit.action.packageDebug'),
        description: t('cockpit.action.packageDebug.desc', {
          command: shortCmd,
          exitCode: state.lastTerminalFailure.exitCode,
        }),
        tooltip: t('cockpit.action.packageDebug.tooltip'),
        icon: 'bug',
        command: 'vibeguard.packageDebugPrompt',
      });
    }

    setupNodes.push({
      kind: 'action',
      id: 'open-architecture-map',
      label: t('cockpit.action.openArchitectureMap'),
      description: t('cockpit.action.openArchitectureMap.desc'),
      tooltip: t('cockpit.action.openArchitectureMap.tooltip'),
      icon: 'type-hierarchy',
      command: 'vibeguard.openArchitectureMap',
    });

    if (!state.isGitRepo) {
      return setupNodes;
    }

    const nodes: CockpitNode[] = [...setupNodes];
    const blast = state.blastRadius;
    if (blast) {
      const levelLabel =
        blast.level === 'critical'
          ? t('cockpit.blast.level.critical')
          : blast.level === 'warning'
            ? t('cockpit.blast.level.warning')
            : t('cockpit.blast.level.safe');
      const icon =
        blast.level === 'critical' ? 'flame' : blast.level === 'warning' ? 'warning' : 'shield';
      const iconColor =
        blast.level === 'critical'
          ? 'testing.iconFailed'
          : blast.level === 'warning'
            ? 'editorWarning.foreground'
            : 'testing.iconPassed';

      nodes.push({
        kind: 'info',
        id: 'blast-radius',
        label: t('cockpit.blast.label', { level: levelLabel }),
        description: t('cockpit.blast.desc', {
          files: blast.changedFiles,
          added: blast.addedLines,
          deleted: blast.deletedLines,
        }),
        tooltip:
          blast.sensitiveFilesTouched.length > 0
            ? t('cockpit.blast.tooltipSensitive', {
                files: blast.sensitiveFilesTouched.join(', '),
              })
            : t('cockpit.blast.tooltipClean'),
        icon,
        iconColor,
      });

      if (blast.sensitiveFilesTouched.length > 0) {
        nodes.push({
          kind: 'info',
          id: 'sensitive-files',
          label: t('cockpit.sensitive.label'),
          description: blast.sensitiveFilesTouched.join(', '),
          icon: 'lock',
          iconColor: 'editorWarning.foreground',
        });
      }
    }

    const snap = state.latestSnapshot;
    const dateLocale = getLocale() === 'fr' ? 'fr-FR' : 'en-US';
    nodes.push({
      kind: 'info',
      id: 'latest-snapshot',
      label: t('cockpit.snapshot.latest'),
      description: snap
        ? new Date(snap.createdAt).toLocaleString(dateLocale)
        : t('cockpit.snapshot.none'),
      tooltip: snap ? `${snap.ref}\n${snap.message}` : t('cockpit.snapshot.noneTooltip'),
      icon: 'history',
    });

    nodes.push(
      {
        kind: 'action',
        id: 'create-snapshot',
        label: t('cockpit.action.createSnapshot'),
        icon: 'save',
        command: 'vibeguard.createSnapshot',
      },
      {
        kind: 'action',
        id: 'rollback-snapshot',
        label: t('cockpit.action.rollbackSnapshot'),
        icon: 'discard',
        command: 'vibeguard.rollbackSnapshot',
      },
    );

    return nodes;
  }

  private buildRadarChildren(entries: StoredDiagnosticEntry[]): CockpitNode[] {
    if (entries.length === 0) {
      return [
        {
          kind: 'info',
          id: 'radar-clean',
          label: t('cockpit.radar.clean'),
          description: t('cockpit.radar.cleanDesc'),
          icon: 'pass',
          iconColor: 'testing.iconPassed',
        },
      ];
    }

    const grouped = new Map<string, { uri: vscode.Uri; entries: StoredDiagnosticEntry[] }>();
    for (const entry of entries) {
      const rel = path.relative(this.workspaceRoot, entry.uri.fsPath).replace(/\\/g, '/');
      const key = rel.startsWith('..') ? entry.uri.fsPath : rel;
      const existing = grouped.get(key);
      if (existing) {
        existing.entries.push(entry);
      } else {
        grouped.set(key, { uri: entry.uri, entries: [entry] });
      }
    }

    return Array.from(grouped.entries()).map(([filePath, group]) => ({
      kind: 'radarFile',
      filePath,
      uri: group.uri,
      entries: group.entries,
    }));
  }

  private async buildPreflightChildren(state: CockpitStateSnapshot): Promise<CockpitNode[]> {
    let gitignoreContent: string | null = null;
    try {
      gitignoreContent = await readFile(path.join(this.workspaceRoot, '.gitignore'), 'utf8');
    } catch {
      gitignoreContent = null;
    }

    const criticalSecretsCount = state.diagnosticEntries.filter(
      (e) => e.finding.ruleId.startsWith('secrets/') && e.finding.severity === 'critical',
    ).length;

    const autoItems = evaluateAutoPreflightChecks({
      isGitRepo: state.isGitRepo,
      gitignoreContent,
      criticalSecretsCount,
    });

    const manualState = this.workspaceState.get<PreflightStateMap>(PREFLIGHT_STATE_KEY, {});
    const manualItems = buildManualPreflightItems(manualState);

    const autoNodes: CockpitNode[] = autoItems.map((item) => {
      if (item.id === 'env-in-gitignore' && !item.passed) {
        return {
          kind: 'action',
          id: `auto-${item.id}`,
          label: item.label,
          description: t('cockpit.preflight.protectEnvAction'),
          tooltip: t('cockpit.preflight.protectEnvTooltip'),
          icon: 'shield',
          command: 'vibeguard.protectEnv',
        };
      }
      return {
        kind: 'info',
        id: `auto-${item.id}`,
        label: item.label,
        description: t('cockpit.preflight.autoBadge'),
        tooltip: item.detail,
        icon: item.passed ? 'pass' : 'error',
        iconColor: item.passed ? 'testing.iconPassed' : 'testing.iconFailed',
      };
    });

    const manualNodes: CockpitNode[] = manualItems.map((item) => ({
      kind: 'action',
      id: `manual-${item.id}`,
      label: item.label,
      description: item.checked ? t('cockpit.preflight.checked') : t('cockpit.preflight.unchecked'),
      tooltip: t('cockpit.preflight.toggleTooltip'),
      icon: item.checked ? 'pass-filled' : 'circle-large-outline',
      command: 'vibeguard.togglePreflightItem',
      arguments: [item.id],
    }));

    return [...autoNodes, ...manualNodes];
  }

  public dispose(): void {
    this.changeEmitter.dispose();
  }
}
