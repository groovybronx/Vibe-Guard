import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { t } from '../i18n';
import type { DashboardViewState } from './dashboardModel';

const ALLOWED_COMMANDS = new Set<string>([
  'vibeguard.createSnapshot',
  'vibeguard.rollbackSnapshot',
  'vibeguard.openArchitectureMap',
  'vibeguard.packageDebugPrompt',
  'vibeguard.initGit',
  'vibeguard.protectEnv',
  'vibeguard.initDebugConfig',
  'vibeguard.initGithubRepo',
  'vibeguard.initGithubWorkflow',
  'vibeguard.initReleaseGuard',
  'vibeguard.syncAgentsMd',
]);

interface DashboardInboundMessage {
  type: 'runCommand';
  command: string;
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
          void vscode.commands.executeCommand(raw.command);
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

    const terminalCmdShort =
      state.terminal.command.length > 24
        ? `${state.terminal.command.slice(0, 21)}...`
        : state.terminal.command;
    const debugBtnClass = state.terminal.hasFailure
      ? 'btn btn-primary btn-debug-alert'
      : 'btn btn-secondary';
    const debugBadgeHtml = state.terminal.hasFailure
      ? `<span class="pill-error">${escapeHtml(terminalCmdShort)} · ${state.terminal.exitCode ?? '?'}</span>`
      : '';

    const setupHtml =
      state.setupActions.length > 0
        ? `<section class="card setup-card">
            <div class="section-title">${escapeHtml(t('dashboard.section.setup'))}</div>
            <div class="setup-list">
              ${state.setupActions
                .map(
                  (
                    action,
                  ) => `<button type="button" class="setup-btn" data-command="${escapeHtml(action.command)}" title="${escapeHtml(action.description)}">
                    <span class="setup-main">
                      <span class="setup-label">${escapeHtml(action.label)}</span>
                      <span class="setup-desc">${escapeHtml(action.description)}</span>
                    </span>
                    ${action.badge ? `<span class="badge-count">${escapeHtml(action.badge)}</span>` : '<span class="setup-arrow">→</span>'}
                  </button>`,
                )
                .join('')}
            </div>
          </section>`
        : '';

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
      gap: 5px;
    }
    .setup-btn {
      appearance: none;
      width: 100%;
      border: 1px solid var(--vscode-panel-border, rgba(127, 127, 127, 0.22));
      border-radius: 4px;
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
      padding: 6px 8px;
      font-family: inherit;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      text-align: left;
    }
    .setup-btn:hover {
      background: var(--vscode-button-secondaryHoverBackground);
    }
    .setup-main {
      display: flex;
      flex-direction: column;
      gap: 1px;
      min-width: 0;
    }
    .setup-label {
      font-size: 12px;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .setup-desc {
      font-size: 10px;
      color: var(--vscode-descriptionForeground);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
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
    .setup-arrow {
      font-size: 12px;
      opacity: 0.8;
      flex-shrink: 0;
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

    <div class="group-label group-divider">${escapeHtml(t('dashboard.group.tools'))}</div>
    <div class="btn-stack">
      <button type="button" class="btn btn-secondary" data-command="vibeguard.openArchitectureMap">
        <svg class="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="2" y="2.25" width="4.5" height="3.5" rx="0.75" />
          <rect x="9.5" y="2.25" width="4.5" height="3.5" rx="0.75" />
          <rect x="5.75" y="10.25" width="4.5" height="3.5" rx="0.75" />
          <path d="M4.25 5.75V8H11.75V5.75M8 8V10.25" />
        </svg>
        <span>${escapeHtml(t('dashboard.btn.architecture'))}</span>
      </button>
      <button type="button" class="${debugBtnClass}" data-command="vibeguard.packageDebugPrompt">
        <span class="btn-label-group">
          <svg class="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M5.5 5.5C5.5 4.12 6.62 3 8 3C9.38 3 10.5 4.12 10.5 5.5V9.5C10.5 11.16 9.38 12.5 8 12.5C6.62 12.5 5.5 11.16 5.5 9.5V5.5Z" />
            <path d="M3 7H5.5M10.5 7H13M3.5 10.5L5.6 9.5M12.5 10.5L10.4 9.5M4 4L5.8 5.2M12 4L10.2 5.2" />
          </svg>
          <span>${escapeHtml(t('dashboard.btn.debug'))}</span>
        </span>
        ${debugBadgeHtml}
      </button>
    </div>
  </section>

  ${setupHtml}

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.querySelectorAll('[data-command]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.hasAttribute('disabled')) {
          return;
        }
        const command = btn.getAttribute('data-command');
        if (command) {
          vscode.postMessage({ type: 'runCommand', command });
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
