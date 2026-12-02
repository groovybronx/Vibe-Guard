import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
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
  latestSnapshot: SnapshotMeta | null;
  blastRadius: BlastRadiusReport | null;
  diagnosticEntries: StoredDiagnosticEntry[];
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
 * Displays 3 collapsible sections: État du projet, Alertes Radar, and Checklist Pre-flight.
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
      item.description = `${element.entries.length} alerte(s)`;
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
    item.description = finding.riskSummary.replace(/^Risque\s*:\s*/i, '');
    item.tooltip = `${finding.riskSummary}\n${finding.impactSummary}`;
    item.contextValue = 'vibeguardAlert';
    item.iconPath =
      finding.severity === 'critical'
        ? new vscode.ThemeIcon('error', new vscode.ThemeColor('testing.iconFailed'))
        : new vscode.ThemeIcon('warning', new vscode.ThemeColor('editorWarning.foreground'));
    item.command = {
      command: 'vscode.open',
      title: "Ouvrir à la ligne de l'alerte",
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
          label: 'État du projet',
          description: state.isGitRepo ? 'Git actif' : 'Git non initialisé',
        },
        {
          kind: 'section',
          id: 'radar',
          label: 'Alertes Radar',
          description: `${criticalCount} critique(s) · ${warningCount} avert.`,
        },
        {
          kind: 'section',
          id: 'preflight',
          label: 'Checklist Pre-flight',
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
    if (!state.isGitRepo) {
      return [
        {
          kind: 'action',
          id: 'init-git',
          label: 'Initialiser le dépôt Git',
          description: '1 clic (.gitignore + main)',
          tooltip:
            'Crée un .gitignore sécurisé, initialise Git sur main et crée le premier commit.',
          icon: 'repo-create',
          command: 'vibeguard.initGit',
        },
      ];
    }

    const nodes: CockpitNode[] = [];
    const blast = state.blastRadius;
    if (blast) {
      const levelLabel =
        blast.level === 'critical' ? 'CRITIQUE' : blast.level === 'warning' ? 'ATTENTION' : 'OK';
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
        label: `Blast Radius : ${levelLabel}`,
        description: `${blast.changedFiles} fichier(s) · +${blast.addedLines} / -${blast.deletedLines}`,
        tooltip:
          blast.sensitiveFilesTouched.length > 0
            ? `Fichiers sensibles : ${blast.sensitiveFilesTouched.join(', ')}`
            : 'Aucun fichier sensible modifié',
        icon,
        iconColor,
      });

      if (blast.sensitiveFilesTouched.length > 0) {
        nodes.push({
          kind: 'info',
          id: 'sensitive-files',
          label: 'Fichiers sensibles touchés',
          description: blast.sensitiveFilesTouched.join(', '),
          icon: 'lock',
          iconColor: 'editorWarning.foreground',
        });
      }
    }

    const snap = state.latestSnapshot;
    nodes.push({
      kind: 'info',
      id: 'latest-snapshot',
      label: 'Dernier snapshot',
      description: snap ? new Date(snap.createdAt).toLocaleString() : 'Aucun snapshot',
      tooltip: snap
        ? `${snap.ref}\n${snap.message}`
        : 'Créez un snapshot pour sécuriser votre travail.',
      icon: 'history',
    });

    nodes.push(
      {
        kind: 'action',
        id: 'create-snapshot',
        label: 'Créer un snapshot',
        icon: 'save',
        command: 'vibeguard.createSnapshot',
      },
      {
        kind: 'action',
        id: 'rollback-snapshot',
        label: 'Rollback vers snapshot',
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
          label: 'Aucune alerte active',
          description: 'Ouvrez ou sauvegardez un fichier pour analyser',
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

    const autoNodes: CockpitNode[] = autoItems.map((item) => ({
      kind: 'info',
      id: `auto-${item.id}`,
      label: item.label,
      description: 'Auto',
      tooltip: item.detail,
      icon: item.passed ? 'pass' : 'error',
      iconColor: item.passed ? 'testing.iconPassed' : 'testing.iconFailed',
    }));

    const manualNodes: CockpitNode[] = manualItems.map((item) => ({
      kind: 'action',
      id: `manual-${item.id}`,
      label: item.label,
      description: item.checked ? 'Validé' : 'À vérifier',
      tooltip: 'Cliquez pour cocher / décocher',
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
