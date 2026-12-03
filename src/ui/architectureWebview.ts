import { randomBytes } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  type ArchitectureGraph,
  type ArchitectureRole,
  buildFocusSubgraph,
  scanWorkspaceArchitecture,
} from '../architecture/architectureScanner';
import { layoutFocusGraph, layoutModulesGraph } from '../architecture/graphLayout';
import { t } from '../i18n';

export type WebviewInboundMessage =
  | { type: 'openFile'; filePath: string; line?: number }
  | { type: 'refresh' }
  | { type: 'openInTab' }
  | { type: 'requestFocus'; targetId: string; depth: number };

export interface ArchitectureWebviewProviders {
  getModifiedFiles?: () => Promise<string[]>;
  getRadarFiles?: () => Set<string>;
  onGraphScanned?: (graph: ArchitectureGraph) => void;
}

const ROLE_COLORS: Record<ArchitectureRole, string> = {
  frontend: '#38bdf8',
  backend: '#34d399',
  database: '#fb923c',
  external: '#c084fc',
  test: '#a3e635',
  tooling: '#94a3b8',
  library: '#fbbf24',
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getRoleLabel(role: ArchitectureRole): string {
  switch (role) {
    case 'frontend':
      return t('arch.layer.frontend');
    case 'backend':
      return t('arch.layer.backend');
    case 'database':
      return t('arch.layer.database');
    case 'external':
      return t('arch.layer.external');
    case 'test':
      return t('arch.role.test');
    case 'tooling':
      return t('arch.role.tooling');
    case 'library':
      return t('arch.role.library');
  }
}

/**
 * Manages the interactive 3-view Architecture Map Webview across both:
 * - `WebviewView` (`vibeguard.architecturePanelView` in the bottom panel)
 * - `WebviewPanel` (`vibeguard.architectureMap` in an editor tab)
 */
export class ArchitectureWebviewController
  implements vscode.WebviewViewProvider, vscode.Disposable
{
  private panel: vscode.WebviewPanel | undefined;
  private panelView: vscode.WebviewView | undefined;
  private readonly workspaceRoot: string;
  private readonly providers: ArchitectureWebviewProviders;
  private cachedGraph: ArchitectureGraph | null = null;

  public constructor(workspaceRoot: string, providers: ArchitectureWebviewProviders = {}) {
    this.workspaceRoot = workspaceRoot;
    this.providers = providers;
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.panelView = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [],
    };

    webviewView.onDidDispose(() => {
      if (this.panelView === webviewView) {
        this.panelView = undefined;
      }
    });

    webviewView.webview.onDidReceiveMessage((message: unknown) => {
      void this.handleMessage(message, webviewView.webview);
    });

    void this.refresh(this.getActiveRelativePath() ?? undefined);
  }

  public async openOrRefresh(activeFilePath?: string): Promise<void> {
    if (this.panel) {
      this.panel.title = t('arch.title');
      this.panel.reveal(vscode.ViewColumn.One);
      await this.refresh(activeFilePath);
      return;
    }

    this.panel = vscode.window.createWebviewPanel(
      'vibeguard.architectureMap',
      t('arch.title'),
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [],
      },
    );

    const createdPanel = this.panel;
    createdPanel.onDidDispose(() => {
      if (this.panel === createdPanel) {
        this.panel = undefined;
      }
    });

    createdPanel.webview.onDidReceiveMessage((message: unknown) => {
      void this.handleMessage(message, createdPanel.webview);
    });

    await this.refresh(activeFilePath);
  }

  public notifyActiveFileChanged(relPath: string): void {
    const payload = { type: 'activeFileChanged', filePath: relPath };
    if (this.panel) {
      void this.panel.webview.postMessage(payload);
    }
    if (this.panelView) {
      void this.panelView.webview.postMessage(payload);
    }
  }

  public async refresh(activeFilePath?: string): Promise<void> {
    if (!this.panel && !this.panelView) {
      return;
    }
    const [graph, modifiedFiles] = await Promise.all([
      scanWorkspaceArchitecture(this.workspaceRoot),
      this.providers.getModifiedFiles ? this.providers.getModifiedFiles() : Promise.resolve([]),
    ]);
    this.cachedGraph = graph;
    this.providers.onGraphScanned?.(graph);
    const radarFiles = this.providers.getRadarFiles
      ? Array.from(this.providers.getRadarFiles())
      : [];

    const extra = {
      activeFilePath: activeFilePath ?? null,
      modifiedFiles,
      radarFiles,
    };

    if (this.panel) {
      this.panel.title = t('arch.title');
      this.panel.webview.html = this.renderHtml(graph, extra, false);
    }
    if (this.panelView) {
      this.panelView.webview.html = this.renderHtml(graph, extra, true);
    }
  }

  private async handleMessage(raw: unknown, sourceWebview: vscode.Webview): Promise<void> {
    if (!raw || typeof raw !== 'object') {
      return;
    }
    const msg = raw as Partial<WebviewInboundMessage>;
    if (msg.type === 'refresh') {
      const activeRel = this.getActiveRelativePath();
      await this.refresh(activeRel ?? undefined);
      return;
    }
    if (msg.type === 'openInTab') {
      const activeRel = this.getActiveRelativePath();
      await this.openOrRefresh(activeRel ?? undefined);
      return;
    }
    if (msg.type === 'requestFocus' && typeof msg.targetId === 'string' && this.cachedGraph) {
      const depth = typeof msg.depth === 'number' ? msg.depth : 1;
      const subgraph = buildFocusSubgraph(this.cachedGraph, msg.targetId, depth);
      const layout = layoutFocusGraph(subgraph);
      void sourceWebview.postMessage({
        type: 'focusData',
        subgraph,
        layout,
      });
      return;
    }
    if (msg.type === 'openFile' && typeof msg.filePath === 'string') {
      const resolved = path.resolve(this.workspaceRoot, msg.filePath);
      const relative = path.relative(this.workspaceRoot, resolved);
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        return;
      }
      try {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(resolved));
        const line = typeof msg.line === 'number' && msg.line > 0 ? msg.line - 1 : 0;
        const pos = new vscode.Position(line, 0);
        await vscode.window.showTextDocument(doc, {
          preview: false,
          selection: new vscode.Range(pos, pos),
        });
      } catch {
        // Ignore missing/unreadable files
      }
    }
  }

  private getActiveRelativePath(): string | null {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.uri.scheme !== 'file') {
      return null;
    }
    const rel = path.relative(this.workspaceRoot, editor.document.uri.fsPath).replace(/\\/g, '/');
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      return null;
    }
    return rel;
  }

  private renderHtml(
    graph: ArchitectureGraph,
    extra: {
      activeFilePath: string | null;
      modifiedFiles: string[];
      radarFiles: string[];
    },
    isCompactPanel = false,
  ): string {
    const nonce = randomBytes(16).toString('hex');
    const modulesLayout = layoutModulesGraph(graph.modules, graph.moduleEdges, graph.moduleCycles);

    const defaultTargetId =
      (extra.activeFilePath && graph.nodes.some((n) => n.id === extra.activeFilePath)
        ? extra.activeFilePath
        : graph.nodes.find((n) => n.kind === 'file')?.id) ?? null;

    const initialFocusSubgraph = defaultTargetId
      ? buildFocusSubgraph(graph, defaultTargetId, 1)
      : null;
    const initialFocusLayout = initialFocusSubgraph ? layoutFocusGraph(initialFocusSubgraph) : null;

    const roleMeta = Object.fromEntries(
      (Object.keys(ROLE_COLORS) as ArchitectureRole[]).map((role) => [
        role,
        { label: getRoleLabel(role), color: ROLE_COLORS[role] },
      ]),
    );

    const payloadJson = JSON.stringify({
      nodes: graph.nodes,
      edges: graph.edges,
      modules: graph.modules,
      moduleEdges: graph.moduleEdges,
      modulesLayout,
      initialTargetId: defaultTargetId,
      initialFocusSubgraph,
      initialFocusLayout,
      modifiedFiles: extra.modifiedFiles,
      radarFiles: extra.radarFiles,
      roleMeta,
      i18n: {
        cycleBadge: t('arch.cycle.badge'),
        filesCount: t('arch.folder.filesCount'),
        drilldownBack: t('arch.module.drilldownBack'),
        moduleFilesTitle: t('arch.module.filesTitle'),
        focusSelectPrompt: t('arch.focus.selectPrompt'),
        exportsTitle: t('arch.file.exports'),
        usesTitle: t('arch.file.uses'),
        importedByTitle: t('arch.file.importedBy'),
        noExports: t('arch.file.noExports'),
        openFile: t('arch.inspector.openFile'),
        none: t('arch.inspector.none'),
        radarBadge: t('arch.badge.radar'),
        modifiedBadge: t('arch.badge.modified'),
      },
    }).replace(/</g, '\\u003c');

    const truncatedHtml = graph.stats.truncated
      ? `<div class="notice">${escapeHtml(
          t('arch.truncatedNotice', { files: graph.stats.totalFilesScanned }),
        )}</div>`
      : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(t('arch.title'))}</title>
  <style nonce="${nonce}">
    * { box-sizing: border-box; }
    html, body {
      height: 100%;
      margin: 0;
      padding: 0;
      overflow: hidden;
      font-family: var(--vscode-font-family, system-ui, sans-serif);
      font-size: var(--vscode-font-size, 13px);
      color: var(--vscode-foreground);
      background-color: var(--vscode-editor-background);
    }
    .app-shell {
      display: flex;
      flex-direction: column;
      height: 100vh;
      width: 100vw;
    }
    .topbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 14px;
      background: var(--vscode-sideBar-background, rgba(128, 128, 128, 0.06));
      border-bottom: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
      z-index: 20;
    }
    .title-group {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .title-group h1 {
      margin: 0;
      font-size: 13.5px;
      font-weight: 600;
    }
    .subtitle {
      font-size: 11.5px;
      color: var(--vscode-descriptionForeground);
    }
    .controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .view-tabs {
      display: inline-flex;
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
      border-radius: 5px;
      overflow: hidden;
    }
    .view-tab {
      border: none;
      background: transparent;
      color: var(--vscode-foreground);
      padding: 4px 10px;
      font-size: 12px;
      cursor: pointer;
    }
    .view-tab.active {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      font-weight: 600;
    }
    .focus-controls {
      display: none;
      align-items: center;
      gap: 8px;
      font-size: 12px;
    }
    .focus-controls.visible {
      display: inline-flex;
    }
    .depth-slider {
      width: 72px;
      cursor: pointer;
    }
    .toggle-btn {
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
      background: transparent;
      color: var(--vscode-foreground);
      padding: 3px 8px;
      border-radius: 4px;
      font-size: 11.5px;
      cursor: pointer;
    }
    .toggle-btn.active {
      border-color: #38bdf8;
      background: rgba(56, 189, 248, 0.16);
      font-weight: 600;
    }
    .search-wrap {
      position: relative;
    }
    .search-input {
      background: var(--vscode-input-background, rgba(128, 128, 128, 0.12));
      color: var(--vscode-input-foreground, var(--vscode-foreground));
      border: 1px solid var(--vscode-input-border, rgba(128, 128, 128, 0.35));
      border-radius: 4px;
      padding: 4px 8px;
      font-size: 12px;
      width: 175px;
      outline: none;
    }
    .search-input:focus {
      border-color: var(--vscode-focusBorder, #38bdf8);
    }
    .search-dropdown {
      position: absolute;
      top: 100%;
      left: 0;
      right: 0;
      max-height: 220px;
      overflow-y: auto;
      background: var(--vscode-sideBar-background, #1e1e1e);
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
      border-radius: 4px;
      z-index: 40;
      display: none;
    }
    .search-dropdown.open {
      display: block;
    }
    .search-item {
      width: 100%;
      text-align: left;
      border: none;
      background: transparent;
      color: var(--vscode-foreground);
      padding: 5px 8px;
      font-size: 11.5px;
      cursor: pointer;
      display: block;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .search-item:hover {
      background: var(--vscode-list-hoverBackground, rgba(128, 128, 128, 0.2));
    }
    .refresh-btn {
      border: none;
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      padding: 4px 10px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 12px;
    }
    .refresh-btn:hover {
      background: var(--vscode-button-hoverBackground);
    }
    .notice {
      padding: 6px 14px;
      font-size: 11.5px;
      background: var(--vscode-editorInfo-background, rgba(56, 189, 248, 0.12));
      border-bottom: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.2));
    }
    .main-area {
      flex: 1;
      position: relative;
      min-height: 0;
      display: flex;
    }
    .canvas-viewport {
      flex: 1;
      position: relative;
      overflow: hidden;
      cursor: grab;
      user-select: none;
      background-image: radial-gradient(var(--vscode-panel-border, rgba(128, 128, 128, 0.2)) 1px, transparent 1px);
      background-size: 20px 20px;
    }
    .canvas-viewport.panning {
      cursor: grabbing;
    }
    .canvas-viewport.hidden {
      display: none;
    }
    .canvas-stage {
      position: absolute;
      top: 0;
      left: 0;
      transform-origin: 0 0;
    }
    .edges-svg {
      position: absolute;
      top: 0;
      left: 0;
      pointer-events: none;
      overflow: visible;
    }
    .edge-path {
      fill: none;
      stroke-width: 1.8;
      transition: opacity 0.15s ease;
    }
    .edge-path.edge-local { stroke: #38bdf8; opacity: 0.72; }
    .edge-path.edge-cross { stroke: #4ade80; opacity: 0.78; }
    .edge-path.edge-external { stroke: #c084fc; stroke-dasharray: 5 4; opacity: 0.82; }
    .edge-path.edge-incoming { stroke: #fbbf24; opacity: 0.85; }
    .edge-path.edge-cycle { stroke: #f87171 !important; stroke-dasharray: 5 3; stroke-width: 2.2; opacity: 0.95 !important; }
    .edge-weight-bg {
      fill: var(--vscode-editor-background, #1e1e1e);
      stroke: var(--vscode-panel-border, rgba(128, 128, 128, 0.4));
      stroke-width: 1;
    }
    .edge-weight-text {
      fill: var(--vscode-foreground);
      font-size: 10px;
      font-weight: 600;
      text-anchor: middle;
      dominant-baseline: central;
    }
    .cycle-box {
      position: absolute;
      border: 1.5px dashed #f87171;
      border-radius: 10px;
      background: rgba(248, 113, 113, 0.06);
      pointer-events: none;
    }
    .cycle-box-label {
      position: absolute;
      top: -10px;
      left: 10px;
      background: #ef4444;
      color: #fff;
      font-size: 10px;
      font-weight: 700;
      padding: 1px 6px;
      border-radius: 4px;
    }
    .graph-node {
      position: absolute;
      border-radius: 7px;
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.3));
      border-left: 4px solid var(--node-accent, #38bdf8);
      background: var(--vscode-editor-background);
      color: var(--vscode-foreground);
      padding: 8px 10px;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 4px;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.16);
      transition: border-color 0.12s ease, box-shadow 0.12s ease;
    }
    .graph-node:hover {
      border-color: var(--node-accent, #38bdf8);
    }
    .graph-node.focal {
      outline: 2px solid #38bdf8;
      box-shadow: 0 0 0 4px rgba(56, 189, 248, 0.2);
    }
    .node-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .node-title {
      font-size: 12px;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .node-meta-row {
      display: flex;
      align-items: center;
      gap: 5px;
      flex-wrap: wrap;
      font-size: 10.5px;
      color: var(--vscode-descriptionForeground);
    }
    .pill {
      font-size: 10px;
      padding: 1px 6px;
      border-radius: 8px;
      font-weight: 600;
      background: rgba(128, 128, 128, 0.2);
    }
    .pill.radar { background: rgba(248, 113, 113, 0.22); color: #f87171; }
    .pill.modified { background: rgba(251, 191, 36, 0.22); color: #fbbf24; }
    .pill.cycle { background: rgba(239, 68, 68, 0.24); color: #f87171; }
    .floating-filter-panel {
      position: absolute;
      top: 12px;
      right: 12px;
      z-index: 15;
      width: 190px;
      padding: 10px;
      border-radius: 7px;
      background: var(--vscode-sideBar-background, #1e1e1e);
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
      display: none;
      flex-direction: column;
      gap: 8px;
      font-size: 11.5px;
    }
    .floating-filter-panel.visible {
      display: flex;
    }
    .filter-section-title {
      font-weight: 600;
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .filter-check {
      display: flex;
      align-items: center;
      gap: 6px;
      cursor: pointer;
    }
    .edge-sample {
      width: 18px;
      height: 0;
      display: inline-block;
      flex-shrink: 0;
      border-top: 2.5px solid currentColor;
    }
    .edge-sample.dashed {
      border-top-style: dashed;
    }
    .edge-c-outgoing, .edge-c-local { color: #38bdf8; }
    .edge-c-incoming { color: #fbbf24; }
    .edge-c-cross { color: #4ade80; }
    .edge-c-external { color: #c084fc; }
    .edge-c-cycle { color: #f87171; }
    .dot-frontend { background-color: #38bdf8; }
    .dot-backend { background-color: #34d399; }
    .dot-database { background-color: #fb923c; }
    .dot-library { background-color: #fbbf24; }
    .dot-external { background-color: #c084fc; }
    .dot-test { background-color: #a3e635; }
    .compact-legend {
      position: absolute;
      bottom: 14px;
      right: 14px;
      z-index: 15;
      max-width: 340px;
      border-radius: 7px;
      background: var(--vscode-sideBar-background, #1e1e1e);
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
      font-size: 11px;
      overflow: hidden;
    }
    .legend-body {
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .legend-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 6px 10px;
    }
    .legend-item {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      color: var(--vscode-descriptionForeground);
    }
    .legend-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      display: inline-block;
      flex-shrink: 0;
    }
    .legend-sym {
      width: 16px;
      height: 16px;
      font-size: 10px;
    }
    body.compact-panel .topbar {
      padding: 5px 10px;
      gap: 6px;
    }
    body.compact-panel .title-group h1 {
      font-size: 12.5px;
    }
    body.compact-panel .subtitle {
      font-size: 11px;
    }
    body.compact-panel .search-input {
      width: 140px;
      padding: 3px 6px;
    }
    body.compact-panel .zoom-controls {
      bottom: 8px;
      left: 8px;
      padding: 2px;
    }
    body.compact-panel .compact-legend {
      bottom: 8px;
      right: 8px;
      max-width: 260px;
    }
    body.compact-panel .floating-filter-panel {
      top: 8px;
      right: 8px;
      padding: 7px 8px;
      gap: 5px;
    }
    .zoom-controls {
      position: absolute;
      bottom: 14px;
      left: 14px;
      z-index: 15;
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 4px;
      border-radius: 6px;
      background: var(--vscode-sideBar-background, #1e1e1e);
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
    }
    .zoom-btn {
      border: none;
      background: transparent;
      color: var(--vscode-foreground);
      padding: 4px 8px;
      border-radius: 4px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
    }
    .zoom-btn:hover {
      background: var(--vscode-list-hoverBackground, rgba(128, 128, 128, 0.2));
    }
    .drilldown-overlay {
      position: absolute;
      top: 12px;
      left: 12px;
      z-index: 16;
      width: 340px;
      max-height: calc(100% - 70px);
      display: none;
      flex-direction: column;
      border-radius: 8px;
      background: var(--vscode-sideBar-background, #1e1e1e);
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.3);
      overflow: hidden;
    }
    .drilldown-overlay.open {
      display: flex;
    }
    .drilldown-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 12px;
      border-bottom: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
      font-weight: 600;
      font-size: 12px;
    }
    .drilldown-list {
      overflow-y: auto;
      padding: 8px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .drilldown-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 6px 8px;
      border-radius: 5px;
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.22));
      background: var(--vscode-editor-background);
      font-size: 11.5px;
    }
    .drilldown-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      cursor: pointer;
      flex: 1;
    }
    .drilldown-name:hover {
      text-decoration: underline;
    }
    .mini-btn {
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
      background: transparent;
      color: var(--vscode-foreground);
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 10.5px;
      cursor: pointer;
    }
    .file-view {
      flex: 1;
      display: none;
      flex-direction: column;
      padding: 18px 24px;
      overflow-y: auto;
      gap: 16px;
    }
    .file-view.visible {
      display: flex;
    }
    .file-view-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
      padding-bottom: 12px;
      border-bottom: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
    }
    .file-view-title {
      font-size: 16px;
      font-weight: 600;
    }
    .file-view-path {
      font-size: 12px;
      color: var(--vscode-descriptionForeground);
      font-family: var(--vscode-editor-font-family, monospace);
    }
    .file-columns {
      display: grid;
      grid-template-columns: repeat(2, minmax(260px, 1fr));
      gap: 20px;
      align-items: start;
    }
    .file-card {
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.25));
      border-radius: 8px;
      padding: 12px 14px;
      background: var(--vscode-sideBar-background, rgba(128, 128, 128, 0.04));
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .file-card h3 {
      margin: 0 0 4px 0;
      font-size: 13px;
      font-weight: 600;
    }
    .sym-row, .dep-row {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      text-align: left;
      padding: 6px 8px;
      border-radius: 5px;
      border: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.2));
      background: var(--vscode-editor-background);
      color: var(--vscode-foreground);
      cursor: pointer;
      font-size: 12px;
    }
    .sym-row:hover, .dep-row:hover {
      border-color: #38bdf8;
    }
    .sym-badge {
      width: 20px;
      height: 20px;
      border-radius: 4px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      font-weight: 700;
      flex-shrink: 0;
    }
    .sym-F { background: rgba(56, 189, 248, 0.2); color: #38bdf8; }
    .sym-C { background: rgba(192, 132, 252, 0.2); color: #c084fc; }
    .sym-I { background: rgba(52, 211, 153, 0.2); color: #34d399; }
    .sym-T { background: rgba(251, 146, 60, 0.2); color: #fb923c; }
    .sym-V { background: rgba(251, 191, 36, 0.2); color: #fbbf24; }
    .sym-line {
      margin-left: auto;
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
    }
  </style>
</head>
<body class="${isCompactPanel ? 'compact-panel' : ''}">
  <div class="app-shell">
    <header class="topbar">
      <div class="title-group">
        <h1>${escapeHtml(t('arch.title'))}</h1>
        <span class="subtitle">${escapeHtml(
          t('arch.subtitle', {
            files: graph.stats.totalFilesScanned,
            modules: graph.stats.moduleCount,
            edges: graph.stats.edgeCount,
            cycles: graph.stats.cycleCount,
          }),
        )}</span>
      </div>
      <div class="controls">
        <div class="view-tabs">
          <button type="button" class="view-tab active" data-view="modules">${escapeHtml(t('arch.view.modules'))}</button>
          <button type="button" class="view-tab" data-view="focus">${escapeHtml(t('arch.view.focus'))}</button>
          <button type="button" class="view-tab" data-view="file">${escapeHtml(t('arch.view.file'))}</button>
        </div>

        <div id="focus-controls" class="focus-controls">
          <label>${escapeHtml(t('arch.focus.depth'))}: <strong id="depth-val">1</strong>
            <input id="depth-slider" class="depth-slider" type="range" min="1" max="4" value="1" />
          </label>
          <button type="button" id="follow-active-btn" class="toggle-btn active">${escapeHtml(t('arch.focus.followActive'))}</button>
        </div>

        <div class="search-wrap">
          <input id="search-input" class="search-input" type="search" placeholder="${escapeHtml(t('arch.search.placeholder'))}" />
          <div id="search-dropdown" class="search-dropdown"></div>
        </div>

        ${isCompactPanel ? `<button type="button" id="open-in-tab-btn" class="toggle-btn">${escapeHtml(t('arch.openInTab'))}</button>` : ''}
        <button type="button" id="refresh-btn" class="refresh-btn">${escapeHtml(t('arch.refresh'))}</button>
      </div>
    </header>

    ${truncatedHtml}

    <main class="main-area">
      <div id="viewport" class="canvas-viewport">
        <div id="stage" class="canvas-stage">
          <svg id="edges-svg" class="edges-svg" aria-hidden="true"></svg>
          <div id="nodes-layer"></div>
        </div>

        <div id="drilldown" class="drilldown-overlay">
          <div class="drilldown-header">
            <span id="drilldown-title"></span>
            <button type="button" id="drilldown-close" class="mini-btn">${escapeHtml(t('arch.module.drilldownBack'))}</button>
          </div>
          <div id="drilldown-list" class="drilldown-list"></div>
        </div>

        <div id="filter-panel" class="floating-filter-panel">
          <div class="filter-section-title">${escapeHtml(t('arch.filter.edges'))}</div>
          <label class="filter-check"><input type="checkbox" class="edge-filter" value="outgoing" checked /> <span class="edge-sample edge-c-outgoing"></span> ${escapeHtml(t('arch.filter.outgoing'))}</label>
          <label class="filter-check"><input type="checkbox" class="edge-filter" value="incoming" checked /> <span class="edge-sample edge-c-incoming"></span> ${escapeHtml(t('arch.filter.incoming'))}</label>
          <label class="filter-check"><input type="checkbox" class="edge-filter" value="external" checked /> <span class="edge-sample dashed edge-c-external"></span> ${escapeHtml(t('arch.layer.external'))}</label>
          <label class="filter-check"><input type="checkbox" class="edge-filter" value="cycle" checked /> <span class="edge-sample dashed edge-c-cycle"></span> ${escapeHtml(t('arch.filter.cycle'))}</label>
        </div>

        <div class="zoom-controls">
          <button type="button" id="zoom-out-btn" class="zoom-btn">-</button>
          <button type="button" id="zoom-reset-btn" class="zoom-btn">100%</button>
          <button type="button" id="zoom-in-btn" class="zoom-btn">+</button>
          <button type="button" id="zoom-fit-btn" class="zoom-btn">${escapeHtml(t('arch.zoom.fit'))}</button>
        </div>
      </div>

      <section id="file-view" class="file-view"></section>

      <div id="compact-legend" class="compact-legend">
        <div class="legend-body">
          <div id="legend-nodes-block">
            <div class="filter-section-title">${escapeHtml(t('arch.legend.nodesTitle'))}</div>
            <div class="legend-grid">
              <span class="legend-item"><span class="legend-dot dot-frontend"></span>${escapeHtml(t('arch.layer.frontend'))}</span>
              <span class="legend-item"><span class="legend-dot dot-backend"></span>${escapeHtml(t('arch.layer.backend'))}</span>
              <span class="legend-item"><span class="legend-dot dot-database"></span>${escapeHtml(t('arch.layer.database'))}</span>
              <span class="legend-item"><span class="legend-dot dot-library"></span>${escapeHtml(t('arch.role.library'))}</span>
              <span class="legend-item"><span class="legend-dot dot-external"></span>${escapeHtml(t('arch.layer.external'))}</span>
              <span class="legend-item"><span class="legend-dot dot-test"></span>${escapeHtml(t('arch.legend.testTooling'))}</span>
            </div>
          </div>
          <div id="legend-edges-block">
            <div class="filter-section-title">${escapeHtml(t('arch.legend.edgesTitle'))}</div>
            <div class="legend-grid">
              <span class="legend-item"><span class="edge-sample edge-c-local"></span>${escapeHtml(t('arch.legend.edgeLocal'))}</span>
              <span class="legend-item"><span class="edge-sample edge-c-cross"></span>${escapeHtml(t('arch.legend.edgeCross'))}</span>
              <span class="legend-item"><span class="edge-sample dashed edge-c-external"></span>${escapeHtml(t('arch.legend.edgeExternal'))}</span>
              <span class="legend-item"><span class="edge-sample dashed edge-c-cycle"></span>${escapeHtml(t('arch.filter.cycle'))}</span>
            </div>
          </div>
          <div id="legend-symbols-block">
            <div class="filter-section-title">${escapeHtml(t('arch.legend.symbolsTitle'))}</div>
            <div class="legend-grid">
              <span class="legend-item"><span class="sym-badge sym-F legend-sym">F</span>${escapeHtml(t('arch.symbol.function'))}</span>
              <span class="legend-item"><span class="sym-badge sym-C legend-sym">C</span>${escapeHtml(t('arch.symbol.class'))}</span>
              <span class="legend-item"><span class="sym-badge sym-I legend-sym">I</span>${escapeHtml(t('arch.symbol.interface'))}</span>
              <span class="legend-item"><span class="sym-badge sym-T legend-sym">T</span>${escapeHtml(t('arch.symbol.type'))}</span>
              <span class="legend-item"><span class="sym-badge sym-V legend-sym">V</span>${escapeHtml(t('arch.symbol.variable'))}</span>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>

  <script nonce="${nonce}">
    (function () {
      const vscode = acquireVsCodeApi();
      const data = ${payloadJson};
      const nodeById = new Map(data.nodes.map((n) => [n.id, n]));
      const moduleById = new Map(data.modules.map((m) => [m.id, m]));
      const modifiedSet = new Set(data.modifiedFiles || []);
      const radarSet = new Set(data.radarFiles || []);

      let currentView = 'modules';
      let selectedTargetId = data.initialTargetId;
      let focusDepth = 1;
      let followActive = true;
      let focusSubgraph = data.initialFocusSubgraph;
      let focusLayout = data.initialFocusLayout;
      const edgeFilters = new Set(['outgoing', 'incoming', 'external', 'cycle']);

      let zoom = 1;
      let panX = 0;
      let panY = 0;
      let isPanning = false;
      let panStartX = 0;
      let panStartY = 0;

      const viewport = document.getElementById('viewport');
      const stage = document.getElementById('stage');
      const svg = document.getElementById('edges-svg');
      const nodesLayer = document.getElementById('nodes-layer');
      const fileView = document.getElementById('file-view');
      const focusControls = document.getElementById('focus-controls');
      const filterPanel = document.getElementById('filter-panel');
      const depthSlider = document.getElementById('depth-slider');
      const depthVal = document.getElementById('depth-val');
      const followBtn = document.getElementById('follow-active-btn');
      const searchInput = document.getElementById('search-input');
      const searchDropdown = document.getElementById('search-dropdown');
      const drilldown = document.getElementById('drilldown');
      const drilldownTitle = document.getElementById('drilldown-title');
      const drilldownList = document.getElementById('drilldown-list');
      const drilldownClose = document.getElementById('drilldown-close');
      const zoomOutBtn = document.getElementById('zoom-out-btn');
      const zoomResetBtn = document.getElementById('zoom-reset-btn');
      const zoomInBtn = document.getElementById('zoom-in-btn');
      const zoomFitBtn = document.getElementById('zoom-fit-btn');
      const refreshBtn = document.getElementById('refresh-btn');
      const openInTabBtn = document.getElementById('open-in-tab-btn');
      const legendNodesBlock = document.getElementById('legend-nodes-block');
      const legendEdgesBlock = document.getElementById('legend-edges-block');
      const legendSymbolsBlock = document.getElementById('legend-symbols-block');
      const viewTabs = Array.from(document.querySelectorAll('.view-tab'));
      const edgeCheckboxes = Array.from(document.querySelectorAll('.edge-filter'));

      function applyTransform() {
        stage.style.transform = 'translate(' + panX + 'px, ' + panY + 'px) scale(' + zoom + ')';
        zoomResetBtn.textContent = Math.round(zoom * 100) + '%';
      }

      function setZoom(nextZoom, anchorX, anchorY) {
        const clamped = Math.min(2.0, Math.max(0.35, nextZoom));
        if (anchorX !== undefined && anchorY !== undefined) {
          const worldX = (anchorX - panX) / zoom;
          const worldY = (anchorY - panY) / zoom;
          panX = anchorX - worldX * clamped;
          panY = anchorY - worldY * clamped;
        }
        zoom = clamped;
        applyTransform();
      }

      function fitLayout(layout) {
        if (!layout) return;
        const vpRect = viewport.getBoundingClientRect();
        const scale = Math.min(
          1.0,
          Math.max(0.35, Math.min((vpRect.width - 32) / layout.width, (vpRect.height - 32) / layout.height)),
        );
        zoom = scale;
        panX = Math.max(12, (vpRect.width - layout.width * scale) / 2);
        panY = Math.max(12, (vpRect.height - layout.height * scale) / 2);
        applyTransform();
      }

      function buildSvgDefs() {
        return (
          '<defs>' +
          '<marker id="m-local" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8"></path></marker>' +
          '<marker id="m-cross" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#4ade80"></path></marker>' +
          '<marker id="m-external" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#c084fc"></path></marker>' +
          '<marker id="m-incoming" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#fbbf24"></path></marker>' +
          '<marker id="m-cycle" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#f87171"></path></marker>' +
          '</defs>'
        );
      }

      function openModuleDrilldown(mod) {
        drilldownTitle.textContent = data.i18n.moduleFilesTitle
          .replace('{module}', mod.label)
          .replace('{count}', String(mod.fileCount));
        drilldownList.innerHTML = '';

        for (const fileId of mod.fileIds) {
          const node = nodeById.get(fileId);
          if (!node) continue;
          const row = document.createElement('div');
          row.className = 'drilldown-item';

          const name = document.createElement('span');
          name.className = 'drilldown-name';
          name.textContent = node.label;
          name.title = node.filePath || node.id;
          name.addEventListener('click', function () {
            if (node.filePath) {
              vscode.postMessage({ type: 'openFile', filePath: node.filePath });
            }
          });

          const focusBtn = document.createElement('button');
          focusBtn.type = 'button';
          focusBtn.className = 'mini-btn';
          focusBtn.textContent = 'Focus';
          focusBtn.addEventListener('click', function () {
            drilldown.classList.remove('open');
            selectFileAndSwitch(node.id, 'focus');
          });

          const fileBtn = document.createElement('button');
          fileBtn.type = 'button';
          fileBtn.className = 'mini-btn';
          fileBtn.textContent = 'File';
          fileBtn.addEventListener('click', function () {
            drilldown.classList.remove('open');
            selectFileAndSwitch(node.id, 'file');
          });

          row.appendChild(name);
          row.appendChild(focusBtn);
          row.appendChild(fileBtn);
          drilldownList.appendChild(row);
        }
        drilldown.classList.add('open');
      }

      function renderModulesView() {
        const layout = data.modulesLayout;
        stage.style.width = layout.width + 'px';
        stage.style.height = layout.height + 'px';
        svg.setAttribute('width', String(layout.width));
        svg.setAttribute('height', String(layout.height));
        svg.setAttribute('viewBox', '0 0 ' + layout.width + ' ' + layout.height);

        let svgHtml = buildSvgDefs();
        for (const edge of layout.edges) {
          const markerId = edge.isCycle ? 'm-cycle' : 'm-' + edge.edgeKind;
          const cls = 'edge-path edge-' + edge.edgeKind + (edge.isCycle ? ' edge-cycle' : '');
          svgHtml += '<path d="' + edge.path + '" class="' + cls + '" marker-end="url(#' + markerId + ')" />';
          if (edge.weight && edge.labelX !== undefined && edge.labelY !== undefined) {
            svgHtml +=
              '<rect x="' + (edge.labelX - 11) + '" y="' + (edge.labelY - 9) + '" width="22" height="18" rx="4" class="edge-weight-bg" />' +
              '<text x="' + edge.labelX + '" y="' + edge.labelY + '" class="edge-weight-text">' + edge.weight + '</text>';
          }
        }
        svg.innerHTML = svgHtml;

        nodesLayer.innerHTML = '';
        for (const box of layout.cycleBoxes) {
          const div = document.createElement('div');
          div.className = 'cycle-box';
          div.style.left = box.x + 'px';
          div.style.top = box.y + 'px';
          div.style.width = box.width + 'px';
          div.style.height = box.height + 'px';
          const lbl = document.createElement('span');
          lbl.className = 'cycle-box-label';
          lbl.textContent = data.i18n.cycleBadge;
          div.appendChild(lbl);
          nodesLayer.appendChild(div);
        }

        for (const mod of data.modules) {
          const pos = layout.nodes[mod.id];
          if (!pos) continue;
          const meta = data.roleMeta[mod.role] || { label: mod.role, color: '#38bdf8' };
          const card = document.createElement('div');
          card.className = 'graph-node';
          card.style.left = pos.x + 'px';
          card.style.top = pos.y + 'px';
          card.style.width = pos.width + 'px';
          card.style.height = pos.height + 'px';
          card.style.setProperty('--node-accent', meta.color);

          const hasRadar = mod.fileIds.some((fid) => radarSet.has(fid));
          const hasModified = mod.fileIds.some((fid) => modifiedSet.has(fid));

          const head = document.createElement('div');
          head.className = 'node-head';
          const title = document.createElement('span');
          title.className = 'node-title';
          title.textContent = mod.label;
          const countPill = document.createElement('span');
          countPill.className = 'pill';
          countPill.textContent = String(mod.fileCount);
          head.appendChild(title);
          head.appendChild(countPill);

          const metaRow = document.createElement('div');
          metaRow.className = 'node-meta-row';
          const roleSpan = document.createElement('span');
          roleSpan.textContent = meta.label;
          metaRow.appendChild(roleSpan);
          if (hasRadar) {
            const p = document.createElement('span');
            p.className = 'pill radar';
            p.textContent = data.i18n.radarBadge;
            metaRow.appendChild(p);
          }
          if (hasModified) {
            const p = document.createElement('span');
            p.className = 'pill modified';
            p.textContent = data.i18n.modifiedBadge;
            metaRow.appendChild(p);
          }

          card.appendChild(head);
          card.appendChild(metaRow);
          card.addEventListener('click', function () {
            openModuleDrilldown(mod);
          });
          nodesLayer.appendChild(card);
        }
        fitLayout(layout);
      }

      function renderFocusView() {
        nodesLayer.innerHTML = '';
        svg.innerHTML = '';

        if (!focusSubgraph || !focusLayout || focusSubgraph.nodes.length === 0) {
          const empty = document.createElement('div');
          empty.style.padding = '32px';
          empty.textContent = data.i18n.focusSelectPrompt;
          nodesLayer.appendChild(empty);
          return;
        }

        const layout = focusLayout;
        stage.style.width = layout.width + 'px';
        stage.style.height = layout.height + 'px';
        svg.setAttribute('width', String(layout.width));
        svg.setAttribute('height', String(layout.height));
        svg.setAttribute('viewBox', '0 0 ' + layout.width + ' ' + layout.height);

        const visibleNodes = new Set([focusSubgraph.targetId]);
        let svgHtml = buildSvgDefs();

        for (const edge of layout.edges) {
          const fromRank = focusSubgraph.rankByNode[edge.from] ?? 0;
          const toRank = focusSubgraph.rankByNode[edge.to] ?? 0;
          const isIncoming = toRank <= 0 && fromRank < toRank;
          const isExt = edge.edgeKind === 'external';
          const isCyc = edge.isCycle;

          let show = true;
          if (isCyc && !edgeFilters.has('cycle')) show = false;
          else if (isExt && !edgeFilters.has('external')) show = false;
          else if (isIncoming && !edgeFilters.has('incoming')) show = false;
          else if (!isIncoming && !isExt && !edgeFilters.has('outgoing')) show = false;

          if (!show) continue;
          visibleNodes.add(edge.from);
          visibleNodes.add(edge.to);

          const colorClass = isCyc
            ? 'edge-cycle'
            : isExt
              ? 'edge-external'
              : isIncoming
                ? 'edge-incoming'
                : 'edge-local';
          const marker = isCyc
            ? 'm-cycle'
            : isExt
              ? 'm-external'
              : isIncoming
                ? 'm-incoming'
                : 'm-local';
          svgHtml += '<path d="' + edge.path + '" class="edge-path ' + colorClass + '" marker-end="url(#' + marker + ')" />';
        }
        svg.innerHTML = svgHtml;

        for (const node of focusSubgraph.nodes) {
          if (!visibleNodes.has(node.id)) continue;
          const pos = layout.nodes[node.id];
          if (!pos) continue;
          const meta = data.roleMeta[node.role] || { label: node.role, color: '#38bdf8' };

          const card = document.createElement('div');
          card.className = 'graph-node' + (node.id === focusSubgraph.targetId ? ' focal' : '');
          card.style.left = pos.x + 'px';
          card.style.top = pos.y + 'px';
          card.style.width = pos.width + 'px';
          card.style.height = pos.height + 'px';
          card.style.setProperty('--node-accent', meta.color);

          const head = document.createElement('div');
          head.className = 'node-head';
          const title = document.createElement('span');
          title.className = 'node-title';
          title.textContent = node.label;
          head.appendChild(title);

          const metaRow = document.createElement('div');
          metaRow.className = 'node-meta-row';
          const roleSpan = document.createElement('span');
          roleSpan.textContent = node.moduleId;
          metaRow.appendChild(roleSpan);

          if (radarSet.has(node.id)) {
            const p = document.createElement('span');
            p.className = 'pill radar';
            p.textContent = data.i18n.radarBadge;
            metaRow.appendChild(p);
          }
          if (modifiedSet.has(node.id)) {
            const p = document.createElement('span');
            p.className = 'pill modified';
            p.textContent = data.i18n.modifiedBadge;
            metaRow.appendChild(p);
          }

          card.appendChild(head);
          card.appendChild(metaRow);

          card.addEventListener('click', function () {
            if (node.id === focusSubgraph.targetId && node.filePath) {
              vscode.postMessage({ type: 'openFile', filePath: node.filePath });
            } else {
              requestFocus(node.id);
            }
          });
          card.addEventListener('dblclick', function () {
            if (node.filePath) {
              vscode.postMessage({ type: 'openFile', filePath: node.filePath });
            }
          });
          nodesLayer.appendChild(card);
        }
        fitLayout(layout);
      }

      function renderFileView() {
        fileView.innerHTML = '';
        const node = selectedTargetId ? nodeById.get(selectedTargetId) : null;
        if (!node) {
          fileView.innerHTML = '<div style="opacity:0.75">' + data.i18n.focusSelectPrompt + '</div>';
          return;
        }

        const header = document.createElement('div');
        header.className = 'file-view-header';
        const left = document.createElement('div');
        const title = document.createElement('div');
        title.className = 'file-view-title';
        title.textContent = node.label;
        const pathEl = document.createElement('div');
        pathEl.className = 'file-view-path';
        pathEl.textContent = node.filePath || node.detail || node.id;
        left.appendChild(title);
        left.appendChild(pathEl);
        header.appendChild(left);

        if (node.filePath) {
          const openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'refresh-btn';
          openBtn.textContent = data.i18n.openFile;
          openBtn.addEventListener('click', function () {
            vscode.postMessage({ type: 'openFile', filePath: node.filePath });
          });
          header.appendChild(openBtn);
        }
        fileView.appendChild(header);

        const cols = document.createElement('div');
        cols.className = 'file-columns';

        const leftCol = document.createElement('div');
        leftCol.style.display = 'flex';
        leftCol.style.flexDirection = 'column';
        leftCol.style.gap = '16px';

        // Exports card
        const exportsCard = document.createElement('div');
        exportsCard.className = 'file-card';
        const expH3 = document.createElement('h3');
        expH3.textContent = data.i18n.exportsTitle.replace('{count}', String(node.exports.length));
        exportsCard.appendChild(expH3);
        if (node.exports.length === 0) {
          const none = document.createElement('div');
          none.style.fontSize = '12px';
          none.style.opacity = '0.7';
          none.textContent = data.i18n.noExports;
          exportsCard.appendChild(none);
        } else {
          const kindMap = { function: 'F', class: 'C', interface: 'I', type: 'T', variable: 'V', default: 'F' };
          for (const sym of node.exports) {
            const letter = kindMap[sym.kind] || 'V';
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'sym-row';
            row.innerHTML =
              '<span class="sym-badge sym-' + letter + '">' + letter + '</span>' +
              '<span>' + sym.name + '</span>' +
              '<span class="sym-line">L' + sym.line + '</span>';
            row.addEventListener('click', function () {
              if (node.filePath) {
                vscode.postMessage({ type: 'openFile', filePath: node.filePath, line: sym.line });
              }
            });
            exportsCard.appendChild(row);
          }
        }
        leftCol.appendChild(exportsCard);

        // Uses card
        const uses = data.edges.filter((e) => e.from === node.id).map((e) => nodeById.get(e.to)).filter(Boolean);
        const usesCard = document.createElement('div');
        usesCard.className = 'file-card';
        const usesH3 = document.createElement('h3');
        usesH3.textContent = data.i18n.usesTitle.replace('{count}', String(uses.length));
        usesCard.appendChild(usesH3);
        if (uses.length === 0) {
          const none = document.createElement('div');
          none.style.fontSize = '12px';
          none.style.opacity = '0.7';
          none.textContent = data.i18n.none;
          usesCard.appendChild(none);
        } else {
          for (const target of uses) {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'dep-row';
            row.textContent = target.filePath || target.label;
            row.addEventListener('click', function () {
              selectFileAndSwitch(target.id, 'file');
            });
            usesCard.appendChild(row);
          }
        }
        leftCol.appendChild(usesCard);

        // Imported by card (right column)
        const importedBy = data.edges.filter((e) => e.to === node.id).map((e) => nodeById.get(e.from)).filter(Boolean);
        const rightCard = document.createElement('div');
        rightCard.className = 'file-card';
        const inH3 = document.createElement('h3');
        inH3.textContent = data.i18n.importedByTitle.replace('{count}', String(importedBy.length));
        rightCard.appendChild(inH3);
        if (importedBy.length === 0) {
          const none = document.createElement('div');
          none.style.fontSize = '12px';
          none.style.opacity = '0.7';
          none.textContent = data.i18n.none;
          rightCard.appendChild(none);
        } else {
          for (const src of importedBy) {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'dep-row';
            row.textContent = src.filePath || src.label;
            row.addEventListener('click', function () {
              selectFileAndSwitch(src.id, 'file');
            });
            rightCard.appendChild(row);
          }
        }

        cols.appendChild(leftCol);
        cols.appendChild(rightCard);
        fileView.appendChild(cols);
      }

      function switchView(nextView) {
        currentView = nextView;
        for (const tab of viewTabs) {
          tab.classList.toggle('active', tab.dataset.view === currentView);
        }
        focusControls.classList.toggle('visible', currentView === 'focus');
        filterPanel.classList.toggle('visible', currentView === 'focus');
        if (legendNodesBlock) {
          legendNodesBlock.style.display = currentView === 'file' ? 'none' : 'block';
        }
        if (legendEdgesBlock) {
          legendEdgesBlock.style.display = currentView === 'modules' ? 'block' : 'none';
        }
        if (legendSymbolsBlock) {
          legendSymbolsBlock.style.display = currentView === 'file' ? 'block' : 'none';
        }
        drilldown.classList.remove('open');

        if (currentView === 'file') {
          viewport.classList.add('hidden');
          fileView.classList.add('visible');
          renderFileView();
        } else {
          fileView.classList.remove('visible');
          viewport.classList.remove('hidden');
          if (currentView === 'modules') {
            renderModulesView();
          } else {
            renderFocusView();
          }
        }
      }

      function requestFocus(targetId) {
        selectedTargetId = targetId;
        vscode.postMessage({ type: 'requestFocus', targetId: targetId, depth: focusDepth });
      }

      function selectFileAndSwitch(targetId, view) {
        selectedTargetId = targetId;
        if (view === 'focus') {
          currentView = 'focus';
          for (const tab of viewTabs) tab.classList.toggle('active', tab.dataset.view === 'focus');
          focusControls.classList.add('visible');
          filterPanel.classList.add('visible');
          fileView.classList.remove('visible');
          viewport.classList.remove('hidden');
          requestFocus(targetId);
        } else {
          switchView(view);
        }
      }

      for (const tab of viewTabs) {
        tab.addEventListener('click', function () {
          const targetView = tab.dataset.view || 'modules';
          if (targetView === 'focus' && selectedTargetId) {
            selectFileAndSwitch(selectedTargetId, 'focus');
          } else {
            switchView(targetView);
          }
        });
      }

      depthSlider.addEventListener('input', function () {
        focusDepth = Number(depthSlider.value);
        depthVal.textContent = String(focusDepth);
        if (selectedTargetId) {
          requestFocus(selectedTargetId);
        }
      });

      followBtn.addEventListener('click', function () {
        followActive = !followActive;
        followBtn.classList.toggle('active', followActive);
      });

      for (const cb of edgeCheckboxes) {
        cb.addEventListener('change', function () {
          if (cb.checked) edgeFilters.add(cb.value);
          else edgeFilters.delete(cb.value);
          if (currentView === 'focus') renderFocusView();
        });
      }

      drilldownClose.addEventListener('click', function () {
        drilldown.classList.remove('open');
      });

      searchInput.addEventListener('input', function () {
        const q = searchInput.value.trim().toLowerCase();
        searchDropdown.innerHTML = '';
        if (!q) {
          searchDropdown.classList.remove('open');
          return;
        }
        const matches = data.nodes
          .filter((n) => n.label.toLowerCase().includes(q) || (n.filePath || '').toLowerCase().includes(q))
          .slice(0, 12);
        if (matches.length === 0) {
          searchDropdown.classList.remove('open');
          return;
        }
        for (const m of matches) {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'search-item';
          item.textContent = m.filePath || m.label;
          item.addEventListener('click', function () {
            searchDropdown.classList.remove('open');
            searchInput.value = '';
            selectFileAndSwitch(m.id, currentView === 'file' ? 'file' : 'focus');
          });
          searchDropdown.appendChild(item);
        }
        searchDropdown.classList.add('open');
      });

      document.addEventListener('click', function (e) {
        if (!e.target.closest('.search-wrap')) {
          searchDropdown.classList.remove('open');
        }
      });

      refreshBtn.addEventListener('click', function () {
        vscode.postMessage({ type: 'refresh' });
      });

      if (openInTabBtn) {
        openInTabBtn.addEventListener('click', function () {
          vscode.postMessage({ type: 'openInTab' });
        });
      }

      zoomInBtn.addEventListener('click', function () {
        const rect = viewport.getBoundingClientRect();
        setZoom(zoom + 0.15, rect.width / 2, rect.height / 2);
      });
      zoomOutBtn.addEventListener('click', function () {
        const rect = viewport.getBoundingClientRect();
        setZoom(zoom - 0.15, rect.width / 2, rect.height / 2);
      });
      zoomResetBtn.addEventListener('click', function () {
        zoom = 1;
        panX = 16;
        panY = 16;
        applyTransform();
      });
      zoomFitBtn.addEventListener('click', function () {
        fitLayout(currentView === 'modules' ? data.modulesLayout : focusLayout);
      });

      viewport.addEventListener(
        'wheel',
        function (e) {
          if (!e.ctrlKey && !e.metaKey) return;
          e.preventDefault();
          const rect = viewport.getBoundingClientRect();
          setZoom(zoom + (e.deltaY < 0 ? 0.12 : -0.12), e.clientX - rect.left, e.clientY - rect.top);
        },
        { passive: false },
      );

      viewport.addEventListener('mousedown', function (e) {
        if (e.button !== 0) return;
        if (e.target.closest('.graph-node, .zoom-controls, .floating-filter-panel, .drilldown-overlay')) return;
        isPanning = true;
        panStartX = e.clientX - panX;
        panStartY = e.clientY - panY;
        viewport.classList.add('panning');
      });

      window.addEventListener('mousemove', function (e) {
        if (!isPanning) return;
        panX = e.clientX - panStartX;
        panY = e.clientY - panStartY;
        applyTransform();
      });

      window.addEventListener('mouseup', function () {
        if (!isPanning) return;
        isPanning = false;
        viewport.classList.remove('panning');
      });

      window.addEventListener('message', function (event) {
        const msg = event.data;
        if (!msg) return;
        if (msg.type === 'focusData') {
          focusSubgraph = msg.subgraph;
          focusLayout = msg.layout;
          if (currentView === 'focus') {
            renderFocusView();
          }
        } else if (msg.type === 'activeFileChanged') {
          if (followActive && msg.filePath && nodeById.has(msg.filePath)) {
            selectedTargetId = msg.filePath;
            if (currentView === 'focus') {
              requestFocus(msg.filePath);
            } else if (currentView === 'file') {
              renderFileView();
            }
          }
        }
      });

      switchView('modules');
    })();
  </script>
</body>
</html>`;
  }

  public dispose(): void {
    this.panel?.dispose();
    this.panel = undefined;
    this.panelView = undefined;
  }
}
