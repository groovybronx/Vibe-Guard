import { access, readFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { hasDependabotConfig } from '../../core/github/githubSecurity';
import { inspectReleaseSetup } from '../../core/release/releaseGuard';
import { hasLefthookConfig } from '../../core/setup/hooksGuard';
import type { StoredDiagnosticEntry } from './diagnostics';
import {
  type AutoPreflightItem,
  buildManualPreflightItems,
  evaluateAutoPreflightChecks,
  type ManualPreflightItem,
  type PreflightStateMap,
} from './preflight';

export const PREFLIGHT_STATE_KEY = 'vibeguard.preflight.manualState';

export type PreflightNode =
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
    };

export interface PreflightProgress {
  passed: number;
  total: number;
}

/**
 * Dedicated TreeDataProvider for the collapsible Pre-flight Checklist view (`vibeguard.preflightView`).
 */
export class PreflightViewProvider
  implements vscode.TreeDataProvider<PreflightNode>, vscode.Disposable
{
  private readonly changeEmitter = new vscode.EventEmitter<PreflightNode | undefined | void>();
  public readonly onDidChangeTreeData = this.changeEmitter.event;

  private readonly workspaceRoot: string;
  private readonly workspaceState: vscode.Memento;
  private readonly loadInput: () => Promise<{
    isGitRepo: boolean;
    diagnosticEntries: StoredDiagnosticEntry[];
  }>;

  public constructor(
    workspaceRoot: string,
    workspaceState: vscode.Memento,
    loadInput: () => Promise<{
      isGitRepo: boolean;
      diagnosticEntries: StoredDiagnosticEntry[];
    }>,
  ) {
    this.workspaceRoot = workspaceRoot;
    this.workspaceState = workspaceState;
    this.loadInput = loadInput;
  }

  public refresh(): void {
    this.changeEmitter.fire();
  }

  public async getProgress(): Promise<PreflightProgress> {
    const { autoItems, manualItems } = await this.evaluateItems();
    const passed =
      autoItems.filter((item) => item.passed).length +
      manualItems.filter((item) => item.checked).length;
    return { passed, total: autoItems.length + manualItems.length };
  }

  private async evaluateItems(): Promise<{
    autoItems: AutoPreflightItem[];
    manualItems: ManualPreflightItem[];
  }> {
    const input = await this.loadInput();
    let gitignoreContent: string | null = null;
    try {
      gitignoreContent = await readFile(path.join(this.workspaceRoot, '.gitignore'), 'utf8');
    } catch {
      gitignoreContent = null;
    }

    const criticalSecretsCount = input.diagnosticEntries.filter(
      (e) => e.finding.ruleId.startsWith('secrets/') && e.finding.severity === 'critical',
    ).length;

    const releaseCandidates = [
      '.github/workflows/release-please.yml',
      'release-please-config.json',
      'CHANGELOG.md',
    ];
    const existingReleasePaths = (
      await Promise.all(
        releaseCandidates.map(async (rel) =>
          (await access(path.join(this.workspaceRoot, rel))
            .then(() => true)
            .catch(() => false))
            ? rel
            : null,
        ),
      )
    ).filter((p): p is string => p !== null);
    const releaseStatus = inspectReleaseSetup(existingReleasePaths);

    const [hasLefthook, hasDependabot] = await Promise.all([
      hasLefthookConfig(this.workspaceRoot),
      hasDependabotConfig(this.workspaceRoot),
    ]);

    const autoItems = evaluateAutoPreflightChecks({
      isGitRepo: input.isGitRepo,
      gitignoreContent,
      criticalSecretsCount,
      hasReleaseGuard: releaseStatus.hasWorkflowOrConfig && releaseStatus.hasChangelog,
      hasLefthookConfig: hasLefthook,
      hasDependabotConfig: hasDependabot,
    });

    const manualState = this.workspaceState.get<PreflightStateMap>(PREFLIGHT_STATE_KEY, {});
    const manualItems = buildManualPreflightItems(manualState);

    return { autoItems, manualItems };
  }

  public getTreeItem(element: PreflightNode): vscode.TreeItem {
    if (element.kind === 'action') {
      const item = new vscode.TreeItem(element.label, vscode.TreeItemCollapsibleState.None);
      item.id = `vibeguard-preflight-${element.id}`;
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

    const item = new vscode.TreeItem(element.label, vscode.TreeItemCollapsibleState.None);
    item.id = `vibeguard-preflight-${element.id}`;
    item.description = element.description;
    item.tooltip = element.tooltip;
    item.iconPath = element.iconColor
      ? new vscode.ThemeIcon(element.icon, new vscode.ThemeColor(element.iconColor))
      : new vscode.ThemeIcon(element.icon);
    return item;
  }

  public async getChildren(element?: PreflightNode): Promise<PreflightNode[]> {
    if (element) {
      return [];
    }

    const { autoItems, manualItems } = await this.evaluateItems();

    const autoNodes: PreflightNode[] = autoItems.map((item) => {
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

    const manualNodes: PreflightNode[] = manualItems.map((item) => ({
      kind: 'action',
      id: `manual-${item.id}`,
      label: item.label,
      description: item.checked ? t('cockpit.preflight.checked') : t('cockpit.preflight.unchecked'),
      tooltip: `${item.label} — ${t('cockpit.preflight.toggleTooltip')}`,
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
