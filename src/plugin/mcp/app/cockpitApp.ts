/// <reference lib="dom" />
import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';
import type { CockpitActionResult, CockpitSnapshot } from '../../../core/cockpit/cockpitService';

const TogglePaneResponseSchema = z.object({ isError: z.boolean().optional() }).passthrough();

const app = new App({ name: 'VibeGuard Cockpit', version: '0.10.0' }, {});

let currentSnapshot: CockpitSnapshot | null = null;
let statusNotice: { text: string; isError: boolean } | null = null;
let canMessage = false;
let isBusy = false;
let confirmRollback = false;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isCockpitSnapshot(value: unknown): value is CockpitSnapshot {
  return Boolean(
    value &&
    typeof value === 'object' &&
    'workspaceRoot' in value &&
    'phase' in value &&
    'docHealth' in value,
  );
}

function isCockpitActionResult(value: unknown): value is CockpitActionResult {
  return Boolean(
    value &&
    typeof value === 'object' &&
    'ok' in value &&
    'message' in value &&
    'snapshot' in value,
  );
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
  const prd = snap.docHealth.prdProgress;
  const blast = snap.blastRadius;
  const blastLevel = !snap.isGitRepo || !blast ? 'inactive' : blast.level;

  const docEntries = (['PRD.md', 'ARCHITECTURE.md', 'README.md', 'AGENTS.md'] as const).map(
    (fileName) => {
      const status = snap.docHealth.docs[fileName].status;
      const short = fileName === 'ARCHITECTURE.md' ? 'ARCH' : fileName.replace('.md', '');
      return `<button type="button" class="doc-pill doc-${status}" data-open-doc="${escapeHtml(fileName)}" title="${escapeHtml(fileName)} (${escapeHtml(status)})">${escapeHtml(short)}</button>`;
    },
  );

  const stackChips = snap.stacks.map((s) => `<span class="chip">${escapeHtml(s)}</span>`).join('');

  const noticeHtml = statusNotice
    ? `<div class="notice ${statusNotice.isError ? 'notice-error' : 'notice-ok'}">${escapeHtml(statusNotice.text)}</div>`
    : '';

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
              : ''
          }
        </div>
      </section>`
    : '';

  const setupHtml =
    snap.setupActions.length > 0
      ? `<section class="card">
          <div class="section-title">Setup Guard</div>
          <div class="btn-stack">
            ${snap.setupActions
              .map(
                (
                  a,
                ) => `<button type="button" class="setup-btn" data-action="${escapeHtml(a.id)}" ${isBusy ? 'disabled' : ''}>
                  <span class="setup-main">
                    <span class="setup-label">${escapeHtml(a.label)}</span>
                    <span class="setup-desc">${escapeHtml(a.description)}</span>
                  </span>
                  <span>→</span>
                </button>`,
              )
              .join('')}
          </div>
        </section>`
      : '';

  const rollbackLabel = confirmRollback ? 'Confirm Rollback?' : 'Rollback';

  root.innerHTML = `
    <header class="header">
      <div>
        <div class="title">${escapeHtml(snap.projectName)}</div>
        <div class="chips">
          <span class="pill pill-phase">${escapeHtml(snap.phase)}</span>
          ${stackChips}
        </div>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="btn-refresh" ${isBusy ? 'disabled' : ''}>Refresh</button>
    </header>

    ${noticeHtml}

    <section class="card">
      <div class="row-between">
        <span class="section-title">PRD Compass &amp; Docs</span>
        <span class="pill">${prd.total > 0 ? `${prd.done}/${prd.total} (${prd.percent}%)` : snap.docHealth.docs['PRD.md'].status}</span>
      </div>
      ${prd.total > 0 ? `<div class="track"><div class="fill fill-ok" style="width:${prd.percent}%"></div></div>` : ''}
      ${prd.nextTask ? `<div class="muted next-task">Next: ${escapeHtml(prd.nextTask)}</div>` : ''}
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

function bindListeners(snap: CockpitSnapshot): void {
  document.getElementById('btn-refresh')?.addEventListener('click', () => {
    void refreshState();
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

  document.querySelectorAll('[data-open-doc]').forEach((el) => {
    el.addEventListener('click', () => {
      const fileName = el.getAttribute('data-open-doc');
      if (!fileName) {
        return;
      }
      const uri = `file://${snap.workspaceRoot}/${fileName}`;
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
      arguments: currentSnapshot ? { workspacePath: currentSnapshot.workspaceRoot } : {},
    });
    if (isCockpitSnapshot(result.structuredContent)) {
      currentSnapshot = result.structuredContent;
      statusNotice = null;
    }
  } catch (error: unknown) {
    statusNotice = { text: `Refresh failed: ${String(error)}`, isError: true };
  } finally {
    isBusy = false;
    render();
  }
}

async function runAction(action: string): Promise<void> {
  isBusy = true;
  render();
  try {
    const result = await app.callServerTool({
      name: 'vibeguard_app_action',
      arguments: {
        ...(currentSnapshot ? { workspacePath: currentSnapshot.workspaceRoot } : {}),
        action,
      },
    });
    if (isCockpitActionResult(result.structuredContent)) {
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
  } catch (error: unknown) {
    statusNotice = { text: `Action failed: ${String(error)}`, isError: true };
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
  if (isCockpitSnapshot(result.structuredContent)) {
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
