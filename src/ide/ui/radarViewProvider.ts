import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import type { StoredDiagnosticEntry } from './diagnostics';

export type RadarNode =
  | {
      kind: 'info';
      id: string;
      label: string;
      description?: string;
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

export interface RadarSummary {
  total: number;
  critical: number;
  warning: number;
}

export function summarizeRadarEntries(entries: readonly StoredDiagnosticEntry[]): RadarSummary {
  let critical = 0;
  for (const entry of entries) {
    if (entry.finding.severity === 'critical') {
      critical += 1;
    }
  }
  return {
    total: entries.length,
    critical,
    warning: entries.length - critical,
  };
}

/**
 * Dedicated TreeDataProvider for the collapsible Radar Alerts view (`vibeguard.radarView`).
 */
export class RadarViewProvider implements vscode.TreeDataProvider<RadarNode>, vscode.Disposable {
  private readonly changeEmitter = new vscode.EventEmitter<RadarNode | undefined | void>();
  public readonly onDidChangeTreeData = this.changeEmitter.event;

  private readonly workspaceRoot: string;
  private readonly getEntries: () => StoredDiagnosticEntry[];

  public constructor(workspaceRoot: string, getEntries: () => StoredDiagnosticEntry[]) {
    this.workspaceRoot = workspaceRoot;
    this.getEntries = getEntries;
  }

  public refresh(): void {
    this.changeEmitter.fire();
  }

  public getTreeItem(element: RadarNode): vscode.TreeItem {
    if (element.kind === 'info') {
      const item = new vscode.TreeItem(element.label, vscode.TreeItemCollapsibleState.None);
      item.id = `vibeguard-radar-${element.id}`;
      item.description = element.description;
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

  public getChildren(element?: RadarNode): RadarNode[] {
    if (!element) {
      const entries = this.getEntries();
      if (entries.length === 0) {
        return [
          {
            kind: 'info',
            id: 'clean',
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

    if (element.kind === 'radarFile') {
      return element.entries.map((entry) => ({ kind: 'radarAlert', entry }));
    }

    return [];
  }

  public dispose(): void {
    this.changeEmitter.dispose();
  }
}
