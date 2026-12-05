/// <reference lib="dom" />
import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';
import type { CockpitActionResult, CockpitSnapshot } from '../../../core/cockpit/cockpitService';
import type { SetupGuardActionTarget, SetupGuardItem } from '../../../core/setup/setupGuard';

interface CockpitUiState extends CockpitSnapshot {
  workspaceResolved?: boolean;
  availableWorkspaces?: string[];
}

interface CockpitActionUiResult extends CockpitActionResult {
  workspaceResolved?: boolean;
  availableWorkspaces?: string[];
  snapshot: CockpitUiState;
}

const TogglePaneResponseSchema = z.object({ isError: z.boolean().optional() }).passthrough();

const app = new App({ name: 'VibeGuard Cockpit', version: '0.10.0' }, {});

let currentSnapshot: CockpitUiState | null = null;
let statusNotice: { text: string; isError: boolean } | null = null;
let canMessage = false;
let isBusy = false;
let confirmRollback = false;
let pinnedWorkspace: string | null = null;
let showWorkspacePicker = false;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isCockpitSnapshot(
  value: object | string | number | boolean | null | undefined,
): value is CockpitUiState {
  return Boolean(
    value &&
    typeof value === 'object' &&
    'workspaceRoot' in value &&
    'phase' in value &&
    'docHealth' in value,
  );
}

function isCockpitActionResult(
  value: object | string | number | boolean | null | undefined,
): value is CockpitActionUiResult {
  return Boolean(
    value &&
    typeof value === 'object' &&
    'ok' in value &&
    'message' in value &&
    'snapshot' in value,
  );
}

function formatCompactPath(fullPath: string): string {
  if (!fullPath) {
    return 'No active workspace';
  }
  const normalized = fullPath.replace(/\\/g, '/');
  const posixMatch = /^\/(?:Users|home)\/[^/]+(\/.*)?$/.exec(normalized);
  if (posixMatch) {
    return `~${posixMatch[1] ?? ''}`;
  }
  const winMatch = /^[A-Za-z]:\/Users\/[^/]+(\/.*)?$/i.exec(normalized);
  if (winMatch) {
    return `~${winMatch[1] ?? ''}`;
  }
  return fullPath;
}

function buildFileUri(workspaceRoot: string, fileName: string): string {
  const normalizedRoot = workspaceRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  const normalizedFile = fileName.replace(/\\/g, '/').replace(/^\/+/, '');
  const combined = `${normalizedRoot}/${normalizedFile}`;
  const encodedPath = combined
    .split('/')
    .map((segment, index) =>
      index === 0 && /^[A-Za-z]:$/.test(segment) ? segment : encodeURIComponent(segment),
    )
    .join('/');
  return encodedPath.startsWith('/') ? `file://${encodedPath}` : `file:///${encodedPath}`;
}

function mapSetupTargetToMcpAction(target: SetupGuardActionTarget): string | null {
  switch (target) {
    case 'initGit':
      return 'initGit';
    case 'protectEnv':
      return 'protectEnv';
    case 'initWorkspaceQuality':
      return 'applyQuality';
    case 'initLefthook':
      return 'setupLefthook';
    case 'initGithubWorkflow':
      return 'setupCi';
    case 'initReleaseGuard':
      return 'setupRelease';
    case 'initDebugConfig':
      return 'setupDebug';
    case 'syncAgentsMd':
      return 'syncAgents';
    case 'configureGithubSecurity':
      return 'githubSecurity';
    case 'scanRadar':
      return 'scanRadar';
    default:
      return null;
  }
}

function renderSetupActionButton(
  target: SetupGuardActionTarget,
  label: string,
  className: string,
  installCommand?: string,
): string {
  const mcpAction = mapSetupTargetToMcpAction(target);
  if (mcpAction) {
    return `<button type="button" class="${className}" data-action="${escapeHtml(mcpAction)}" ${isBusy ? 'disabled' : ''}>${escapeHtml(label)}</button>`;
  }
  if (canMessage || installCommand) {
    return `<button type="button" class="${className}" data-setup-target="${escapeHtml(target)}"${installCommand ? ` data-install-cmd="${escapeHtml(installCommand)}"` : ''} ${isBusy ? 'disabled' : ''}>${escapeHtml(label)}</button>`;
  }
  return '';
}

function renderSetupHtml(snap: CockpitUiState): string {
  const cards = snap.setupCards ?? [];
  if (cards.length === 0) {
    return '';
  }
  const allOkCount = cards.filter((c) => c.status === 'ok').length;
  const pillClass = allOkCount === cards.length ? 'pill-safe' : 'pill-warning';

  return `<section class="card">
    <div class="row-between">
      <span class="section-title">Setup Guard</span>
      <span class="pill ${pillClass}">${allOkCount}/${cards.length}</span>
    </div>
    <div class="btn-stack">
      ${cards
        .map((card) => {
          const isOpen = card.status !== 'ok';
          const cardPillClass =
            card.status === 'ok'
              ? 'pill-safe'
              : card.status === 'warning'
                ? 'pill-critical'
                : 'pill-warning';
          const itemsHtml = card.items
            .map((item: SetupGuardItem) => {
              const btnHtml =
                item.actionId && item.actionLabel
                  ? renderSetupActionButton(
                      item.actionId,
                      item.actionLabel,
                      'setup-install-btn',
                      item.installCommand,
                    )
                  : '';
              return `<div class="setup-item">
                <span class="setup-dot dot-${item.status}" aria-hidden="true"></span>
                <div class="setup-item-main">
                  <span class="setup-item-label">${escapeHtml(item.label)}</span>
                  <span class="setup-item-detail">${escapeHtml(item.detail)}</span>
                </div>
                ${btnHtml}
              </div>`;
            })
            .join('');

          const globalBtnHtml =
            card.globalActionId && card.globalActionLabel && card.items.length > 1
              ? renderSetupActionButton(
                  card.globalActionId,
                  card.globalActionLabel,
                  'btn btn-secondary btn-sm setup-global-btn',
                )
              : '';

          return `<details class="setup-accordion" ${isOpen ? 'open' : ''}>
            <summary class="setup-acc-summary">
              <span class="setup-acc-title">
                <span class="setup-chevron" aria-hidden="true">▸</span>
                <span>${escapeHtml(card.title)}</span>
              </span>
              <span class="pill ${cardPillClass}">${card.doneCount}/${card.totalCount}</span>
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
}

function renderLoading(message = 'Loading VibeGuard Cockpit...'): void {
  const root = document.getElementById('app');
  if (!root) {
    return;
  }
  root.innerHTML = `<div class="card muted">${escapeHtml(message)}</div>`;
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) {
    return;
  }
  if (!currentSnapshot) {
    renderLoading();
    return;
  }

  const snap = currentSnapshot;
  const isResolved = snap.workspaceResolved !== false && snap.workspaceRoot.length > 0;
  const availableWorkspaces = snap.availableWorkspaces ?? [];
  const prd = snap.docHealth.prdProgress;
  const blast = snap.blastRadius;
  const blastLevel = !snap.isGitRepo || !blast ? 'inactive' : blast.level;

  const noticeHtml = statusNotice
    ? `<div class="notice ${statusNotice.isError ? 'notice-error' : 'notice-ok'}">${escapeHtml(statusNotice.text)}</div>`
    : '';

  const pickerHtml =
    showWorkspacePicker || !isResolved
      ? `<section class="card switcher-bar">
          <div class="row-between">
            <span class="section-title">Workspace</span>
            ${
              pinnedWorkspace
                ? '<button type="button" class="btn btn-secondary btn-sm" id="btn-ws-auto">Auto</button>'
                : ''
            }
          </div>
          ${
            availableWorkspaces.length > 0
              ? `<select id="select-ws" class="select-ws">
                  ${availableWorkspaces
                    .map(
                      (ws) =>
                        `<option value="${escapeHtml(ws)}" ${ws === snap.workspaceRoot ? 'selected' : ''}>${escapeHtml(formatCompactPath(ws))}</option>`,
                    )
                    .join('')}
                </select>`
              : ''
          }
          <div class="ws-input-row">
            <input id="input-ws-path" class="input-text" type="text" placeholder="/path/to/project" value="${escapeHtml(snap.workspaceRoot)}" />
            <button type="button" class="btn btn-primary btn-sm" id="btn-ws-load" ${isBusy ? 'disabled' : ''}>Load</button>
          </div>
        </section>`
      : '';

  if (!isResolved) {
    root.innerHTML = `
      <header class="header">
        <div>
          <div class="title">VibeGuard Cockpit</div>
          <div class="path-sub">No active workspace detected</div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-refresh" ${isBusy ? 'disabled' : ''}>Refresh</button>
      </header>
      ${noticeHtml}
      <section class="card">
        <div class="section-title">Select Workspace</div>
        <div class="muted">Start a prompt in your workspace or select/enter your project path below.</div>
      </section>
      ${pickerHtml}
    `;
    bindListeners(snap);
    return;
  }

  const docEntries = (['PRD.md', 'ARCHITECTURE.md', 'README.md', 'AGENTS.md'] as const).map(
    (fileName) => {
      const status = snap.docHealth.docs[fileName].status;
      const short = fileName === 'ARCHITECTURE.md' ? 'ARCH' : fileName.replace('.md', '');
      return `<button type="button" class="doc-pill doc-${status}" data-open-doc="${escapeHtml(fileName)}" title="${escapeHtml(fileName)} (${escapeHtml(status)})">${escapeHtml(short)}</button>`;
    },
  );

  const stackChips = snap.stacks.map((s) => `<span class="chip">${escapeHtml(s)}</span>`).join('');

  const agentActionsHtml = canMessage
    ? `<section class="card">
        <div class="section-title">Agent Workflow</div>
        <div class="btn-stack">
          ${
            snap.phase === 'empty-folder' || snap.phase === 'needs-kickoff'
              ? '<button type="button" class="btn btn-primary" data-send-msg="kickoff">Start Kickoff (PRD &amp; Architecture)</button>'
              : ''
          }
          ${
            prd.nextTask
              ? `<button type="button" class="btn btn-secondary" data-send-msg="milestone">Plan Next Milestone (/plan)</button>`
              : snap.phase !== 'empty-folder' &&
                  snap.phase !== 'needs-kickoff' &&
                  prd.total > 0 &&
                  prd.done >= prd.total
                ? `<button type="button" class="btn btn-secondary" data-send-msg="new-iteration">Start New Iteration (Update PRD.md)</button>`
                : ''
          }
        </div>
      </section>`
    : '';

  const setupHtml = renderSetupHtml(snap);

  const rollbackLabel = confirmRollback ? 'Confirm Rollback?' : 'Rollback';

  root.innerHTML = `
    <header class="header">
      <div>
        <div class="title" title="${escapeHtml(snap.workspaceRoot)}">${escapeHtml(snap.projectName)}</div>
        <div class="path-sub" title="${escapeHtml(snap.workspaceRoot)}">${escapeHtml(formatCompactPath(snap.workspaceRoot))}</div>
        <div class="chips">
          <span class="pill pill-phase">${escapeHtml(snap.phase)}</span>
          ${stackChips}
        </div>
      </div>
      <div class="header-actions">
        <button type="button" class="btn btn-secondary btn-sm" id="btn-ws-toggle" ${isBusy ? 'disabled' : ''}>Switch</button>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-refresh" ${isBusy ? 'disabled' : ''}>Refresh</button>
      </div>
    </header>

    ${noticeHtml}
    ${pickerHtml}

    <section class="card">
      <div class="row-between">
        <span class="section-title">PRD Compass &amp; Docs</span>
        <span class="pill">${prd.total > 0 ? `${prd.done}/${prd.total} (${prd.percent}%)` : snap.docHealth.docs['PRD.md'].status}</span>
      </div>
      ${prd.total > 0 ? `<div class="track"><div class="fill fill-ok" style="width:${prd.percent}%"></div></div>` : ''}
      ${
        prd.nextTask
          ? `<div class="muted next-task">Next: ${escapeHtml(prd.nextTask)}</div>`
          : prd.total > 0 && prd.done >= prd.total
            ? '<div class="muted next-task">All milestones completed</div>'
            : ''
      }
      <div class="doc-pills">${docEntries.join('')}</div>
    </section>

    ${agentActionsHtml}

    <section class="card">
      <div class="row-between">
        <span class="section-title">Git Safety Net</span>
        <span class="pill pill-${blastLevel}">${escapeHtml(blastLevel.toUpperCase())}</span>
      </div>
      <div class="muted">
        ${
          snap.isGitRepo && blast
            ? `${blast.changedFiles} file(s) · +${blast.addedLines} / -${blast.deletedLines}`
            : 'Git not initialized'
        }
      </div>
      <div class="muted">Latest snapshot: ${escapeHtml(snap.snapshots[0]?.id ?? 'none')}</div>
      <div class="btn-grid">
        <button type="button" class="btn btn-primary" data-action="createSnapshot" ${!snap.isGitRepo || isBusy ? 'disabled' : ''}>Snapshot</button>
        <button type="button" class="btn ${confirmRollback ? 'btn-danger' : 'btn-secondary'}" id="btn-rollback" ${!snap.isGitRepo || snap.snapshots.length === 0 || isBusy ? 'disabled' : ''}>${rollbackLabel}</button>
      </div>
    </section>

    ${setupHtml}
  `;

  bindListeners(snap);
}

function bindListeners(snap: CockpitUiState): void {
  document.getElementById('btn-refresh')?.addEventListener('click', () => {
    void refreshState();
  });

  document.getElementById('btn-ws-toggle')?.addEventListener('click', () => {
    showWorkspacePicker = !showWorkspacePicker;
    render();
  });

  document.getElementById('btn-ws-auto')?.addEventListener('click', () => {
    pinnedWorkspace = null;
    showWorkspacePicker = false;
    void refreshState();
  });

  const selectWs = document.getElementById('select-ws') as HTMLSelectElement | null;
  selectWs?.addEventListener('change', () => {
    if (selectWs.value) {
      pinnedWorkspace = selectWs.value;
      showWorkspacePicker = false;
      void refreshState();
    }
  });

  const loadCustomWorkspace = (): void => {
    const input = document.getElementById('input-ws-path') as HTMLInputElement | null;
    const candidate = input?.value.trim() ?? '';
    if (candidate) {
      pinnedWorkspace = candidate;
      showWorkspacePicker = false;
      void refreshState();
    }
  };

  document.getElementById('btn-ws-load')?.addEventListener('click', loadCustomWorkspace);
  document.getElementById('input-ws-path')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      loadCustomWorkspace();
    }
  });

  document.getElementById('btn-rollback')?.addEventListener('click', () => {
    if (!confirmRollback) {
      confirmRollback = true;
      render();
      return;
    }
    confirmRollback = false;
    void runAction('rollbackLatest');
  });

  document.querySelectorAll('[data-action]').forEach((el) => {
    el.addEventListener('click', () => {
      const action = el.getAttribute('data-action');
      if (action) {
        confirmRollback = false;
        void runAction(action);
      }
    });
  });

  document.querySelectorAll('[data-setup-target]').forEach((el) => {
    el.addEventListener('click', () => {
      const target = el.getAttribute('data-setup-target');
      const installCmd = el.getAttribute('data-install-cmd');
      if (!target) {
        return;
      }
      if (canMessage) {
        const prompt = installCmd
          ? `Run the setup install command in the workspace terminal: \`${installCmd}\``
          : `Help me configure VibeGuard setup target: ${target}`;
        void app.sendMessage({
          role: 'user',
          content: [{ type: 'text', text: prompt }],
        });
      } else if (installCmd) {
        statusNotice = { text: `Run in terminal: ${installCmd}`, isError: false };
        render();
      }
    });
  });

  document.querySelectorAll('[data-open-doc]').forEach((el) => {
    el.addEventListener('click', () => {
      const fileName = el.getAttribute('data-open-doc');
      if (!fileName) {
        return;
      }
      const uri = buildFileUri(snap.workspaceRoot, fileName);
      void app
        .request(
          {
            method: 'com.google.antigravity/toggle-aux-pane',
            params: { tabType: 'fileView', uri },
          },
          TogglePaneResponseSchema,
        )
        .catch(() => {
          statusNotice = { text: `Open ${fileName} in editor (${uri})`, isError: false };
          render();
        });
    });
  });

  document.querySelectorAll('[data-send-msg]').forEach((el) => {
    el.addEventListener('click', () => {
      const kind = el.getAttribute('data-send-msg');
      const text =
        kind === 'kickoff'
          ? 'Use the vibeguard-kickoff skill to frame this project (PRD.md, ARCHITECTURE.md, README.md) before writing code.'
          : kind === 'new-iteration'
            ? '/plan Propose and add the next milestone to PRD.md before implementing new features.'
            : `/plan Implement the next PRD.md task: ${snap.docHealth.prdProgress.nextTask ?? ''}`;
      void app.sendMessage({
        role: 'user',
        content: [{ type: 'text', text }],
      });
    });
  });
}

async function refreshState(): Promise<void> {
  isBusy = true;
  render();
  try {
    const result = await app.callServerTool({
      name: 'vibeguard_app_refresh',
      arguments: pinnedWorkspace ? { workspacePath: pinnedWorkspace } : {},
    });
    if (
      typeof result.structuredContent === 'object' &&
      result.structuredContent !== null &&
      isCockpitSnapshot(result.structuredContent)
    ) {
      currentSnapshot = result.structuredContent;
      statusNotice = null;
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    statusNotice = { text: `Refresh failed: ${msg}`, isError: true };
  } finally {
    isBusy = false;
    render();
  }
}

async function runAction(action: string): Promise<void> {
  isBusy = true;
  render();
  try {
    const targetWorkspace =
      pinnedWorkspace ??
      (currentSnapshot?.workspaceRoot ? currentSnapshot.workspaceRoot : undefined);
    const result = await app.callServerTool({
      name: 'vibeguard_app_action',
      arguments: {
        ...(targetWorkspace ? { workspacePath: targetWorkspace } : {}),
        action,
      },
    });
    if (
      typeof result.structuredContent === 'object' &&
      result.structuredContent !== null &&
      isCockpitActionResult(result.structuredContent)
    ) {
      currentSnapshot = result.structuredContent.snapshot;
      const warnSuffix =
        result.structuredContent.warnings && result.structuredContent.warnings.length > 0
          ? ` (${result.structuredContent.warnings.join(' · ')})`
          : '';
      statusNotice = {
        text: `${result.structuredContent.message}${warnSuffix}`,
        isError: !result.structuredContent.ok,
      };
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    statusNotice = { text: `Action failed: ${msg}`, isError: true };
  } finally {
    isBusy = false;
    render();
  }
}

// Register handlers BEFORE connect() per Antigravity MCP Apps lifecycle rules.
app.ontoolinput = () => {
  renderLoading();
};

app.ontoolresult = (result) => {
  if (
    typeof result.structuredContent === 'object' &&
    result.structuredContent !== null &&
    isCockpitSnapshot(result.structuredContent)
  ) {
    currentSnapshot = result.structuredContent;
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
};

async function init(): Promise<void> {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) {
    applyDocumentTheme(ctx.theme);
  }
  if (ctx?.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
  const caps = app.getHostCapabilities();
  canMessage = Boolean(caps?.message);

  if (!currentSnapshot) {
    await refreshState();
  } else {
    render();
  }
}

void init();
