/// <reference lib="dom" />
import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';
import { APP_VERSION } from '../../../core/version';
import {
  buildFileUri,
  type CockpitActionUiResult,
  type CockpitNotice,
  type CockpitUiState,
  escapeHtml,
  renderCockpitHtml,
} from './cockpitRenderer';

const TogglePaneResponseSchema = z.object({ isError: z.boolean().optional() }).passthrough();

const app = new App({ name: 'VibeGuard Cockpit', version: APP_VERSION }, {});

let currentSnapshot: CockpitUiState | null = null;
let statusNotice: CockpitNotice | null = null;
let canMessage = false;
let isBusy = false;
let confirmRollback = false;
let pinnedWorkspace: string | null = null;
let showWorkspacePicker = false;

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

  root.innerHTML = renderCockpitHtml({
    snap: currentSnapshot,
    statusNotice,
    canMessage,
    isBusy,
    confirmRollback,
    pinnedWorkspace,
    showWorkspacePicker,
  });

  bindListeners(currentSnapshot);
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
      if (
        result.structuredContent.workspaceResolved === false &&
        result.structuredContent.errorMessage
      ) {
        pinnedWorkspace = null;
        statusNotice = { text: result.structuredContent.errorMessage, isError: true };
      } else {
        statusNotice = null;
      }
    } else {
      statusNotice = { text: 'Refresh returned an unexpected response payload.', isError: true };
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
    } else {
      statusNotice = { text: 'Action returned an unexpected response payload.', isError: true };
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
