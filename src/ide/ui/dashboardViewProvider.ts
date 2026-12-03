import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { type DashboardViewState, mapSetupActionTargetToCommand } from './dashboardModel';

const ALLOWED_COMMANDS = new Set<string>([
  'vibeguard.createSnapshot',
  'vibeguard.rollbackSnapshot',
  'vibeguard.scanWorkspace',
  'vibeguard.initGit',
  'vibeguard.protectEnv',
  'vibeguard.initWorkspaceQuality',
  'vibeguard.initLefthook',
  'vibeguard.installCliTool',
  'vibeguard.initDebugConfig',
  'vibeguard.initGithubRepo',
  'vibeguard.configureGithubSecurity',
  'vibeguard.initGithubWorkflow',
  'vibeguard.initReleaseGuard',
  'vibeguard.syncAgentsMd',
  'vibeguard.openDoc',
]);

interface DashboardInboundMessage {
  type: 'runCommand';
  command: string;
  arg?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isDashboardInboundMessage(value: unknown): value is DashboardInboundMessage {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const msg = value as Partial<DashboardInboundMessage>;
  return msg.type === 'runCommand' && typeof msg.command === 'string';
}

/**
 * WebviewViewProvider for the compact VibeGuard Dashboard & Actions (`vibeguard.dashboardView`).
 */
export class DashboardViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly loadState: () => Promise<DashboardViewState>;

  public constructor(loadState: () => Promise<DashboardViewState>) {
    this.loadState = loadState;
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [],
    };

    this.disposables.push(
      webviewView.webview.onDidReceiveMessage((raw: unknown) => {
        if (!isDashboardInboundMessage(raw)) {
          return;
        }
        if (ALLOWED_COMMANDS.has(raw.command)) {
          if (
            (raw.command === 'vibeguard.openDoc' || raw.command === 'vibeguard.installCliTool') &&
            typeof raw.arg === 'string'
          ) {
            void vscode.commands.executeCommand(raw.command, raw.arg);
          } else {
            void vscode.commands.executeCommand(raw.command);
          }
        }
      }),
      webviewView.onDidDispose(() => {
        if (this.view === webviewView) {
          this.view = undefined;
        }
      }),
    );

    void this.refresh();
  }

  public async refresh(): Promise<void> {
    if (!this.view) {
      return;
    }
    const state = await this.loadState();
    if (!this.view) {
      return;
    }
    this.view.webview.html = this.renderHtml(state);
  }

  private renderHtml(state: DashboardViewState): string {
    const nonce = randomBytes(16).toString('hex');
    const csp = [
      "default-src 'none'",
      `style-src 'nonce-${nonce}'`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');

    const blastClass =
      state.blast.level === 'critical'
        ? 'level-critical'
        : state.blast.level === 'warning'
          ? 'level-warning'
          : state.blast.level === 'ok'
            ? 'level-ok'
            : 'level-inactive';

    const metricsText = state.git.isGitRepo
      ? t('dashboard.blast.metrics', {
          files: state.blast.changedFiles,
          added: state.blast.addedLines,
          deleted: state.blast.deletedLines,
        })
      : t('dashboard.blast.gitRequired');

    const sensitiveHtml =
      state.blast.sensitiveFilesTouched.length > 0
        ? `<div class="sensitive-alert" title="${escapeHtml(state.blast.sensitiveFilesTouched.join(', '))}">
            <span class="sensitive-label">${escapeHtml(t('dashboard.blast.sensitive'))}:</span>
            <span class="sensitive-files">${escapeHtml(state.blast.sensitiveFilesTouched.join(', '))}</span>
          </div>`
        : '';

    const disabledAttr = state.git.isGitRepo ? '' : 'disabled';

    const prdBadgeText =
      state.prdCompass.total > 0
        ? `${state.prdCompass.done}/${state.prdCompass.total}`
        : state.prdCompass.hasPrd
          ? 'OK'
          : t('dashboard.prd.missing');
    const prdNextHtml = state.prdCompass.nextTask
      ? `<div class="muted prd-next" title="${escapeHtml(state.prdCompass.nextTask)}">${escapeHtml(t('dashboard.prd.next'))}: ${escapeHtml(state.prdCompass.nextTask)}</div>`
      : '';
    const docPillsHtml = state.prdCompass.docs
      .map(
        (doc) =>
          `<button type="button" class="doc-pill doc-${doc.status}" data-command="vibeguard.openDoc" data-arg="${escapeHtml(doc.fileName)}" title="${escapeHtml(doc.fileName)} (${escapeHtml(doc.status)})">${escapeHtml(doc.shortLabel)}</button>`,
      )
      .join('');

    const cardsToShow = state.setupCards.filter(
      (card) => card.status !== 'ok' || card.items.some((item) => item.status !== 'ok'),
    );
    const allOkCount = state.setupCards.filter((c) => c.status === 'ok').length;
    const setupSummaryLabel = `${allOkCount}/${state.setupCards.length}`;

    const setupHtml = `<section class="card setup-card">
      <div class="row-between">
        <span class="section-title">${escapeHtml(t('dashboard.section.setup'))}</span>
        <span class="status-pill ${cardsToShow.length === 0 ? 'level-ok' : 'level-warning'}">${escapeHtml(setupSummaryLabel)}</span>
      </div>
      <div class="setup-list">
        ${state.setupCards
          .map((card) => {
            const isOpen = card.status !== 'ok';
            const cardPillClass =
              card.status === 'ok'
                ? 'level-ok'
                : card.status === 'warning'
                  ? 'level-warning'
                  : 'level-inactive';
            const itemsHtml = card.items
              .map((item) => {
                const dotClass = `dot-${item.status}`;
                const targetCmd = item.actionId
                  ? mapSetupActionTargetToCommand(item.actionId)
                  : null;
                const actionBtnHtml =
                  targetCmd && item.actionLabel
                    ? `<button type="button" class="setup-install-btn" data-command="${escapeHtml(targetCmd.command)}"${targetCmd.arg ? ` data-arg="${escapeHtml(targetCmd.arg)}"` : ''} title="${escapeHtml(item.detail)}">${escapeHtml(item.actionLabel)}</button>`
                    : '';
                return `<div class="setup-item">
                  <span class="setup-dot ${dotClass}" aria-hidden="true"></span>
                  <div class="setup-item-main">
                    <span class="setup-item-label">${escapeHtml(item.label)}</span>
                    <span class="setup-item-detail" title="${escapeHtml(item.detail)}">${escapeHtml(item.detail)}</span>
                  </div>
                  ${actionBtnHtml}
                </div>`;
              })
              .join('');

            const globalCmd = card.globalActionId
              ? mapSetupActionTargetToCommand(card.globalActionId)
              : null;
            const globalBtnHtml =
              globalCmd && card.globalActionLabel && card.items.length > 1
                ? `<button type="button" class="btn btn-secondary setup-global-btn" data-command="${escapeHtml(globalCmd.command)}"${globalCmd.arg ? ` data-arg="${escapeHtml(globalCmd.arg)}"` : ''}>${escapeHtml(card.globalActionLabel)}</button>`
                : '';

            return `<details class="setup-accordion" ${isOpen ? 'open' : ''}>
              <summary class="setup-acc-summary">
                <span class="setup-acc-title">
                  <span class="setup-chevron" aria-hidden="true">▸</span>
                  <span>${escapeHtml(card.title)}</span>
                </span>
                <span class="setup-acc-meta">
                  ${card.badge ? `<span class="badge-count">${escapeHtml(card.badge)}</span>` : ''}
                  <span class="setup-count-pill ${cardPillClass}">${card.doneCount}/${card.totalCount}</span>
                </span>
              </summary>
              <div class="setup-acc-body">
                ${itemsHtml}
                ${globalBtnHtml}
              </div>
            </details>`;
          })
          .join('')}
      </div>
    </section>`;

    return `<!DOCTYPE html>
<html lang="${escapeHtml(state.locale)}">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style nonce="${nonce}">
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 8px 10px 12px;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size, 12px);
      color: var(--vscode-foreground);
      background: var(--vscode-sideBar-background);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .card {
      background: var(--vscode-editorWidget-background, rgba(127, 127, 127, 0.08));
      border: 1px solid var(--vscode-panel-border, rgba(127, 127, 127, 0.2));
      border-radius: 6px;
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .row-between {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .section-title {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--vscode-descriptionForeground);
    }
    .status-pill {
      font-size: 11px;
      font-weight: 600;
      padding: 2px 7px;
      border-radius: 999px;
      border: 1px solid transparent;
    }
    .status-pill.level-ok {
      color: var(--vscode-testing-iconPassed, #34d399);
      border-color: var(--vscode-testing-iconPassed, #34d399);
    }
    .status-pill.level-warning {
      color: var(--vscode-editorWarning-foreground, #fbbf24);
      border-color: var(--vscode-editorWarning-foreground, #fbbf24);
    }
    .status-pill.level-critical {
      color: var(--vscode-testing-iconFailed, #f87171);
      border-color: var(--vscode-testing-iconFailed, #f87171);
    }
    .status-pill.level-inactive {
      color: var(--vscode-descriptionForeground);
      border-color: var(--vscode-panel-border, rgba(127, 127, 127, 0.3));
    }
    .blast-track {
      width: 100%;
      height: 6px;
      border-radius: 999px;
      background: rgba(127, 127, 127, 0.22);
      overflow: hidden;
    }
    .blast-fill {
      height: 100%;
      width: ${state.blast.fillPercent}%;
      border-radius: 999px;
      transition: width 180ms ease;
    }
    .blast-fill.level-ok { background: var(--vscode-testing-iconPassed, #34d399); }
    .blast-fill.level-warning { background: var(--vscode-editorWarning-foreground, #fbbf24); }
    .blast-fill.level-critical { background: var(--vscode-testing-iconFailed, #f87171); }
    .blast-fill.level-inactive { background: var(--vscode-descriptionForeground); }
    .prd-fill {
      height: 100%;
      width: ${state.prdCompass.percent}%;
      border-radius: 999px;
      transition: width 180ms ease;
      background: var(--vscode-testing-iconPassed, #34d399);
    }
    .muted {
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .sensitive-alert {
      font-size: 11px;
      padding: 4px 6px;
      border-radius: 4px;
      border: 1px solid var(--vscode-editorWarning-foreground, #fbbf24);
      background: rgba(251, 191, 36, 0.12);
      display: flex;
      gap: 4px;
      overflow: hidden;
    }
    .sensitive-label { font-weight: 600; flex-shrink: 0; }
    .sensitive-files { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .snapshot-line {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 11px;
      border-top: 1px solid var(--vscode-panel-border, rgba(127, 127, 127, 0.16));
      padding-top: 5px;
    }
    .group-label {
      font-size: 11px;
      font-weight: 600;
      color: var(--vscode-descriptionForeground);
      margin-bottom: 2px;
    }
    .btn-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
    }
    .btn-stack {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .btn {
      appearance: none;
      border: 1px solid transparent;
      border-radius: 4px;
      padding: 6px 8px;
      font-family: inherit;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      text-align: center;
    }
    .btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .btn-primary {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
    }
    .btn-primary:hover:not(:disabled) {
      background: var(--vscode-button-hoverBackground);
    }
    .btn-secondary {
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }
    .btn-secondary:hover:not(:disabled) {
      background: var(--vscode-button-secondaryHoverBackground);
    }
    .btn-debug-alert {
      justify-content: space-between;
      border-color: var(--vscode-testing-iconFailed, #f87171);
    }
    .pill-error {
      font-size: 10px;
      padding: 1px 5px;
      border-radius: 4px;
      background: rgba(248, 113, 113, 0.2);
      color: var(--vscode-testing-iconFailed, #f87171);
      max-width: 110px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .btn-icon {
      width: 14px;
      height: 14px;
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .btn-label-group {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .group-divider {
      border-top: 1px solid var(--vscode-panel-border, rgba(127, 127, 127, 0.2));
      margin: 4px 0 2px;
      padding-top: 6px;
    }
    .setup-card {
      border-color: color-mix(in srgb, var(--vscode-focusBorder, #38bdf8) 35%, transparent);
      background: color-mix(
        in srgb,
        var(--vscode-focusBorder, #38bdf8) 6%,
        var(--vscode-editorWidget-background, rgba(127, 127, 127, 0.08))
      );
    }
    .setup-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .setup-accordion {
      border: 1px solid var(--vscode-panel-border, rgba(127, 127, 127, 0.22));
      border-radius: 5px;
      background: var(--vscode-editor-background);
      overflow: hidden;
    }
    .setup-acc-summary {
      list-style: none;
      cursor: pointer;
      padding: 6px 8px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 11px;
      font-weight: 600;
      user-select: none;
    }
    .setup-acc-summary::-webkit-details-marker {
      display: none;
    }
    .setup-acc-summary:hover {
      background: var(--vscode-list-hoverBackground, rgba(127, 127, 127, 0.1));
    }
    .setup-acc-title {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
    }
    .setup-chevron {
      font-size: 10px;
      transition: transform 120ms ease;
      display: inline-block;
    }
    .setup-accordion[open] .setup-chevron {
      transform: rotate(90deg);
    }
    .setup-acc-meta {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .setup-count-pill {
      font-size: 10px;
      font-weight: 600;
      padding: 1px 6px;
      border-radius: 999px;
      border: 1px solid var(--vscode-panel-border, rgba(127, 127, 127, 0.3));
    }
    .setup-count-pill.level-ok {
      color: var(--vscode-testing-iconPassed, #34d399);
      border-color: var(--vscode-testing-iconPassed, #34d399);
    }
    .setup-count-pill.level-warning {
      color: var(--vscode-testing-iconFailed, #f87171);
      border-color: var(--vscode-testing-iconFailed, #f87171);
    }
    .setup-acc-body {
      border-top: 1px solid var(--vscode-panel-border, rgba(127, 127, 127, 0.16));
      padding: 6px 8px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .setup-item {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    .setup-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .dot-ok { background: var(--vscode-testing-iconPassed, #34d399); }
    .dot-missing { background: var(--vscode-editorWarning-foreground, #fbbf24); }
    .dot-warning { background: var(--vscode-testing-iconFailed, #f87171); }
    .setup-item-main {
      display: flex;
      flex-direction: column;
      min-width: 0;
      flex: 1;
    }
    .setup-item-label {
      font-size: 11px;
      font-weight: 500;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .setup-item-detail {
      font-size: 10px;
      color: var(--vscode-descriptionForeground);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .setup-install-btn {
      appearance: none;
      border: 1px solid var(--vscode-panel-border, rgba(127, 127, 127, 0.3));
      border-radius: 4px;
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      padding: 2px 7px;
      font-family: inherit;
      font-size: 10px;
      font-weight: 600;
      cursor: pointer;
      flex-shrink: 0;
    }
    .setup-install-btn:hover {
      background: var(--vscode-button-hoverBackground);
    }
    .setup-global-btn {
      margin-top: 2px;
      padding: 4px 8px;
      font-size: 11px;
    }
    .badge-count {
      font-size: 10px;
      font-weight: 600;
      padding: 1px 6px;
      border-radius: 999px;
      background: var(--vscode-badge-background);
      color: var(--vscode-badge-foreground);
      flex-shrink: 0;
    }
    .prd-next {
      margin-top: 6px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .doc-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      margin-top: 8px;
    }
    .doc-pill {
      appearance: none;
      border: 1px solid var(--vscode-panel-border, rgba(127, 127, 127, 0.25));
      border-radius: 4px;
      padding: 2px 6px;
      font-size: 10px;
      font-weight: 600;
      font-family: inherit;
      cursor: pointer;
      background: var(--vscode-editor-background);
      color: var(--vscode-foreground);
    }
    .doc-pill.doc-ready {
      border-color: rgba(46, 160, 67, 0.5);
      background: rgba(46, 160, 67, 0.14);
    }
    .doc-pill.doc-skeleton {
      border-color: rgba(210, 153, 34, 0.55);
      background: rgba(210, 153, 34, 0.14);
    }
    .doc-pill.doc-missing {
      opacity: 0.65;
    }
  </style>
</head>
<body>
  <section class="card">
    <div class="row-between">
      <span class="section-title">${escapeHtml(t('dashboard.blast.title'))}</span>
      <span class="status-pill ${blastClass}">${escapeHtml(state.blast.label)}</span>
    </div>
    <div class="blast-track"><div class="blast-fill ${blastClass}"></div></div>
    <div class="muted">${escapeHtml(metricsText)}</div>
    ${sensitiveHtml}
    <div class="snapshot-line" title="${escapeHtml(state.git.snapshotTooltip)}">
      <span class="muted">${escapeHtml(t('dashboard.snapshot.label'))}</span>
      <span>${escapeHtml(state.git.snapshotLabel)}</span>
    </div>
  </section>

  <section class="card">
    <div class="group-label">${escapeHtml(t('dashboard.group.git'))}</div>
    <div class="btn-grid">
      <button type="button" class="btn btn-primary" data-command="vibeguard.createSnapshot" ${disabledAttr}>
        <svg class="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M8 1.75L13 3.75V7.75C13 10.9 10.85 13.45 8 14.25C5.15 13.45 3 10.9 3 7.75V3.75L8 1.75Z" />
          <path d="M5.75 8.25L7.25 9.75L10.5 6.25" />
        </svg>
        <span>${escapeHtml(t('dashboard.btn.snapshot'))}</span>
      </button>
      <button type="button" class="btn btn-secondary" data-command="vibeguard.rollbackSnapshot" ${disabledAttr}>
        <svg class="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3.5 6.25H9.75C11.68 6.25 13.25 7.82 13.25 9.75C13.25 11.68 11.68 13.25 9.75 13.25H6.25" />
          <path d="M6.25 3.5L3.25 6.25L6.25 9" />
        </svg>
        <span>${escapeHtml(t('dashboard.btn.rollback'))}</span>
      </button>
    </div>
  </section>

  ${setupHtml}

  <section class="card">
    <div class="row-between">
      <span class="section-title">${escapeHtml(t('dashboard.prd.title'))}</span>
      <span class="status-pill level-ok">${escapeHtml(prdBadgeText)}</span>
    </div>
    ${state.prdCompass.total > 0 ? `<div class="blast-track"><div class="prd-fill"></div></div>` : ''}
    ${prdNextHtml}
    <div class="doc-pills">${docPillsHtml}</div>
  </section>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.querySelectorAll('[data-command]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.hasAttribute('disabled')) {
          return;
        }
        const command = btn.getAttribute('data-command');
        const arg = btn.getAttribute('data-arg') || undefined;
        if (command) {
          vscode.postMessage({ type: 'runCommand', command, arg });
        }
      });
    });
  </script>
</body>
</html>`;
  }

  public dispose(): void {
    for (const disposable of this.disposables) {
      disposable.dispose();
    }
    this.disposables.length = 0;
  }
}
