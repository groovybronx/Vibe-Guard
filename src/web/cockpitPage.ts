/**
 * Renders the standalone VibeGuard Cockpit HTML page for the local web preview server.
 * Preserves the exact visual design system of the Antigravity MCP App Cockpit
 * while communicating over local HTTP endpoints (`/api/snapshot`, `/api/action`, `/api/radar`, `/api/doc`).
 */
export function renderWebCockpitHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VibeGuard Cockpit</title>
  <meta name="description" content="Active project guardrail, polyglot setup orchestrator, and workflow cockpit for AI-assisted coding." />
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 20px 16px 36px;
      background: #111318;
      color: #eef1f7;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px;
      line-height: 1.45;
    }
    .shell {
      max-width: 780px;
      margin: 0 auto;
    }
    .header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 14px;
    }
    .header-actions { display: flex; gap: 6px; flex-shrink: 0; }
    .title { font-size: 18px; font-weight: 700; }
    .path-sub {
      font-size: 11px;
      color: #9aa4b5;
      word-break: break-all;
      margin-top: 2px;
    }
    .switcher-bar { display: flex; flex-direction: column; gap: 6px; }
    .ws-input-row { display: flex; gap: 6px; }
    .input-text {
      width: 100%;
      padding: 6px 8px;
      border-radius: 6px;
      font-size: 12px;
      font-family: inherit;
      background: #111318;
      color: #eef1f7;
      border: 1px solid rgba(127, 127, 127, 0.3);
    }
    .chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
    .chip, .pill {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      background: #1c2029;
      border: 1px solid rgba(127, 127, 127, 0.25);
      color: #eef1f7;
    }
    .pill-warning { border-color: #d29922; color: #f0c05a; }
    .pill-critical { border-color: #f85149; color: #ff7b72; }
    .pill-safe { border-color: #2ea043; color: #56d364; }
    .card {
      background: #181b22;
      border: 1px solid rgba(127, 127, 127, 0.22);
      border-radius: 8px;
      padding: 12px 14px;
      margin-bottom: 12px;
    }
    .row-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .section-title { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
    .muted { font-size: 12px; color: #9aa4b5; margin-top: 4px; }
    .track {
      height: 6px;
      border-radius: 999px;
      background: rgba(127, 127, 127, 0.2);
      margin-top: 8px;
      overflow: hidden;
    }
    .fill { height: 100%; border-radius: 999px; background: #2ea043; }
    .doc-pills { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .doc-pill {
      appearance: none;
      border: 1px solid rgba(127, 127, 127, 0.3);
      border-radius: 5px;
      padding: 4px 9px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      background: transparent;
      color: #eef1f7;
    }
    .doc-ready { border-color: rgba(46, 160, 67, 0.55); background: rgba(46, 160, 67, 0.14); }
    .doc-skeleton { border-color: rgba(210, 153, 34, 0.55); background: rgba(210, 153, 34, 0.14); }
    .doc-missing { opacity: 0.6; }
    .btn-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px; }
    .btn-stack { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
    .btn {
      appearance: none;
      border-radius: 6px;
      padding: 7px 10px;
      font-size: 12px;
      font-weight: 600;
      font-family: inherit;
      cursor: pointer;
      border: 1px solid rgba(127, 127, 127, 0.25);
    }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .btn-sm { padding: 4px 8px; font-size: 11px; }
    .btn-primary { background: #2563eb; color: #fff; border-color: #2563eb; }
    .btn-secondary { background: #111318; color: #eef1f7; }
    .btn-danger { background: #b91c1c; color: #fff; border-color: #b91c1c; }
    .setup-accordion {
      border: 1px solid rgba(127, 127, 127, 0.25);
      border-radius: 6px;
      background: #111318;
      overflow: hidden;
    }
    .setup-acc-summary {
      list-style: none;
      cursor: pointer;
      padding: 8px 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12px;
      font-weight: 600;
      user-select: none;
    }
    .setup-acc-summary::-webkit-details-marker { display: none; }
    .setup-acc-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
    .setup-chevron { font-size: 10px; display: inline-block; transition: transform 120ms ease; }
    .setup-accordion[open] .setup-chevron { transform: rotate(90deg); }
    .setup-acc-body {
      border-top: 1px solid rgba(127, 127, 127, 0.2);
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .setup-item { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .setup-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
    .dot-ok { background: #2ea043; }
    .dot-missing { background: #d29922; }
    .dot-warning { background: #f85149; }
    .setup-item-main { display: flex; flex-direction: column; min-width: 0; flex: 1; }
    .setup-item-label { font-size: 12px; font-weight: 500; }
    .setup-item-detail { font-size: 11px; color: #9aa4b5; }
    .setup-install-btn {
      appearance: none;
      border-radius: 5px;
      padding: 3px 8px;
      font-size: 11px;
      font-weight: 600;
      font-family: inherit;
      cursor: pointer;
      border: 1px solid #2563eb;
      background: #2563eb;
      color: #fff;
      flex-shrink: 0;
    }
    .setup-install-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .setup-global-btn { width: 100%; margin-top: 2px; }
    .notice {
      border-radius: 6px;
      padding: 8px 10px;
      margin-bottom: 12px;
      font-size: 12px;
      border: 1px solid rgba(46, 160, 67, 0.5);
      background: rgba(46, 160, 67, 0.12);
    }
    .notice-error { border-color: rgba(248, 81, 73, 0.55); background: rgba(248, 81, 73, 0.14); }
    .finding-list { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
    .finding-item {
      border: 1px solid rgba(127, 127, 127, 0.25);
      border-radius: 6px;
      padding: 8px 10px;
      background: #111318;
    }
    .finding-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12px;
      font-weight: 600;
    }
    .doc-viewer {
      margin-top: 10px;
      border-top: 1px solid rgba(127, 127, 127, 0.22);
      padding-top: 10px;
    }
    .doc-pre {
      margin: 8px 0 0;
      padding: 10px;
      max-height: 320px;
      overflow: auto;
      border-radius: 6px;
      background: #111318;
      border: 1px solid rgba(127, 127, 127, 0.25);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11.5px;
      white-space: pre-wrap;
      word-break: break-word;
      color: #dbe3f0;
    }
  </style>
</head>
<body>
  <main class="shell" id="app">
    <div class="card muted">Loading VibeGuard Cockpit...</div>
  </main>
  <script>
    (function () {
      let currentSnapshot = null;
      let radarReport = null;
      let activeDoc = null;
      let statusNotice = null;
      let isBusy = false;
      let confirmRollback = false;
      let showWorkspacePicker = false;
      let pinnedWorkspace = '';

      function escapeHtml(value) {
        return String(value)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function mapSetupTargetToAction(target) {
        switch (target) {
          case 'initGit': return 'initGit';
          case 'protectEnv': return 'protectEnv';
          case 'initWorkspaceQuality': return 'applyQuality';
          case 'initLefthook': return 'setupLefthook';
          case 'initGithubWorkflow': return 'setupCi';
          case 'initReleaseGuard': return 'setupRelease';
          default: return null;
        }
      }

      function renderSetupActionButton(target, label, className, installCommand) {
        const action = mapSetupTargetToAction(target);
        if (action) {
          return '<button type="button" class="' + className + '" data-action="' + escapeHtml(action) + '" ' + (isBusy ? 'disabled' : '') + '>' + escapeHtml(label) + '</button>';
        }
        if (installCommand) {
          return '<button type="button" class="' + className + '" data-install-cmd="' + escapeHtml(installCommand) + '" ' + (isBusy ? 'disabled' : '') + '>' + escapeHtml(label) + '</button>';
        }
        return '';
      }

      function renderSetupHtml(snap) {
        const cards = snap.setupCards || [];
        if (cards.length === 0) return '';
        const allOkCount = cards.filter(function (c) { return c.status === 'ok'; }).length;
        const pillClass = allOkCount === cards.length ? 'pill-safe' : 'pill-warning';

        return '<section class="card">' +
          '<div class="row-between">' +
            '<span class="section-title">Setup Guard</span>' +
            '<span class="pill ' + pillClass + '">' + allOkCount + '/' + cards.length + '</span>' +
          '</div>' +
          '<div class="btn-stack">' +
            cards.map(function (card) {
              const isOpen = card.status !== 'ok';
              const cardPillClass = card.status === 'ok' ? 'pill-safe' : card.status === 'warning' ? 'pill-critical' : 'pill-warning';
              const itemsHtml = card.items.map(function (item) {
                const btnHtml = item.actionId && item.actionLabel
                  ? renderSetupActionButton(item.actionId, item.actionLabel, 'setup-install-btn', item.installCommand)
                  : '';
                return '<div class="setup-item">' +
                  '<span class="setup-dot dot-' + escapeHtml(item.status) + '" aria-hidden="true"></span>' +
                  '<div class="setup-item-main">' +
                    '<span class="setup-item-label">' + escapeHtml(item.label) + '</span>' +
                    '<span class="setup-item-detail">' + escapeHtml(item.detail) + '</span>' +
                  '</div>' +
                  btnHtml +
                '</div>';
              }).join('');

              const globalBtnHtml = card.globalActionId && card.globalActionLabel && card.items.length > 1
                ? renderSetupActionButton(card.globalActionId, card.globalActionLabel, 'btn btn-secondary btn-sm setup-global-btn')
                : '';

              return '<details class="setup-accordion" ' + (isOpen ? 'open' : '') + '>' +
                '<summary class="setup-acc-summary">' +
                  '<span class="setup-acc-title">' +
                    '<span class="setup-chevron" aria-hidden="true">▸</span>' +
                    '<span>' + escapeHtml(card.title) + '</span>' +
                  '</span>' +
                  '<span class="pill ' + cardPillClass + '">' + card.doneCount + '/' + card.totalCount + '</span>' +
                '</summary>' +
                '<div class="setup-acc-body">' + itemsHtml + globalBtnHtml + '</div>' +
              '</details>';
            }).join('') +
          '</div>' +
        '</section>';
      }

      function renderRadarHtml() {
        const scannedCount = radarReport ? radarReport.filesScanned : 0;
        const findings = radarReport ? radarReport.findings : [];
        const pillClass = !radarReport ? '' : findings.length === 0 ? 'pill-safe' : 'pill-warning';
        const badgeText = !radarReport ? 'Ready' : findings.length + ' finding(s)';

        let bodyHtml = '<div class="muted">Run local static analysis for client env leaks (NEXT_PUBLIC_*/VITE_*) and useEffect cost loops.</div>';
        if (radarReport) {
          if (findings.length === 0) {
            bodyHtml = '<div class="muted">Scanned ' + scannedCount + ' file(s) — no vibecoding traps detected.</div>';
          } else {
            bodyHtml = '<div class="muted">Scanned ' + scannedCount + ' file(s).</div>' +
              '<div class="finding-list">' +
              findings.map(function (item) {
                const sevClass = item.severity === 'critical' ? 'pill-critical' : 'pill-warning';
                return '<div class="finding-item">' +
                  '<div class="finding-head">' +
                    '<span>' + escapeHtml(item.filePath) + ':' + (item.line + 1) + ' (' + escapeHtml(item.ruleId) + ')</span>' +
                    '<span class="pill ' + sevClass + '">' + escapeHtml(item.severity.toUpperCase()) + '</span>' +
                  '</div>' +
                  '<div class="muted">' + escapeHtml(item.riskSummary) + '</div>' +
                '</div>';
              }).join('') +
              '</div>';
          }
        }

        return '<section class="card">' +
          '<div class="row-between">' +
            '<span class="section-title">VibeCoding Radar</span>' +
            '<span class="pill ' + pillClass + '">' + escapeHtml(badgeText) + '</span>' +
          '</div>' +
          bodyHtml +
          '<div class="btn-grid">' +
            '<button type="button" class="btn btn-secondary" id="btn-scan-workspace" ' + (isBusy ? 'disabled' : '') + '>Scan Workspace</button>' +
            '<button type="button" class="btn btn-secondary" id="btn-scan-fixtures" ' + (isBusy ? 'disabled' : '') + '>Test Radar Fixtures</button>' +
          '</div>' +
        '</section>';
      }

      function render() {
        const root = document.getElementById('app');
        if (!root) return;
        if (!currentSnapshot) {
          root.innerHTML = '<div class="card muted">Loading VibeGuard Cockpit...</div>';
          return;
        }

        const snap = currentSnapshot;
        const prd = snap.docHealth.prdProgress;
        const blast = snap.blastRadius;
        const blastLevel = !snap.isGitRepo || !blast ? 'inactive' : blast.level;

        const noticeHtml = statusNotice
          ? '<div class="notice ' + (statusNotice.isError ? 'notice-error' : 'notice-ok') + '">' + escapeHtml(statusNotice.text) + '</div>'
          : '';

        const pickerHtml = showWorkspacePicker
          ? '<section class="card switcher-bar">' +
              '<div class="row-between">' +
                '<span class="section-title">Workspace Subdirectory</span>' +
                (pinnedWorkspace ? '<button type="button" class="btn btn-secondary btn-sm" id="btn-ws-reset">Reset</button>' : '') +
              '</div>' +
              '<div class="ws-input-row">' +
                '<input id="input-ws-path" class="input-text" type="text" placeholder="Subdirectory inside workspace (e.g. plugin)" value="' + escapeHtml(pinnedWorkspace) + '" />' +
                '<button type="button" class="btn btn-primary btn-sm" id="btn-ws-load" ' + (isBusy ? 'disabled' : '') + '>Load</button>' +
              '</div>' +
            '</section>'
          : '';

        const docEntries = ['PRD.md', 'ARCHITECTURE.md', 'README.md', 'AGENTS.md'].map(function (fileName) {
          const status = snap.docHealth.docs[fileName].status;
          const short = fileName === 'ARCHITECTURE.md' ? 'ARCH' : fileName.replace('.md', '');
          return '<button type="button" class="doc-pill doc-' + escapeHtml(status) + '" data-open-doc="' + escapeHtml(fileName) + '" title="' + escapeHtml(fileName) + ' (' + escapeHtml(status) + ')">' + escapeHtml(short) + '</button>';
        });

        const docViewerHtml = activeDoc
          ? '<div class="doc-viewer">' +
              '<div class="row-between">' +
                '<span class="section-title">' + escapeHtml(activeDoc.name) + '</span>' +
                '<button type="button" class="btn btn-secondary btn-sm" id="btn-close-doc">Close</button>' +
              '</div>' +
              '<pre class="doc-pre">' + escapeHtml(activeDoc.content) + '</pre>' +
            '</div>'
          : '';

        const stackChips = snap.stacks.map(function (s) {
          return '<span class="chip">' + escapeHtml(s) + '</span>';
        }).join('');

        const rollbackLabel = confirmRollback ? 'Confirm Rollback?' : 'Rollback';

        root.innerHTML =
          '<header class="header">' +
            '<div>' +
              '<div class="title" title="' + escapeHtml(snap.workspaceRoot) + '">' + escapeHtml(snap.projectName) + '</div>' +
              '<div class="path-sub" title="' + escapeHtml(snap.workspaceRoot) + '">' + escapeHtml(snap.workspaceRoot) + '</div>' +
              '<div class="chips">' +
                '<span class="pill">' + escapeHtml(snap.phase) + '</span>' +
                stackChips +
              '</div>' +
            '</div>' +
            '<div class="header-actions">' +
              '<button type="button" class="btn btn-secondary btn-sm" id="btn-ws-toggle" ' + (isBusy ? 'disabled' : '') + '>Workspace</button>' +
              '<button type="button" class="btn btn-secondary btn-sm" id="btn-refresh" ' + (isBusy ? 'disabled' : '') + '>Refresh</button>' +
            '</div>' +
          '</header>' +
          noticeHtml +
          pickerHtml +
          '<section class="card">' +
            '<div class="row-between">' +
              '<span class="section-title">PRD Compass &amp; Docs</span>' +
              '<span class="pill">' + (prd.total > 0 ? prd.done + '/' + prd.total + ' (' + prd.percent + '%)' : escapeHtml(snap.docHealth.docs['PRD.md'].status)) + '</span>' +
            '</div>' +
            (prd.total > 0 ? '<div class="track"><div class="fill" style="width:' + prd.percent + '%"></div></div>' : '') +
            (prd.nextTask
              ? '<div class="muted">Next: ' + escapeHtml(prd.nextTask) + '</div>'
              : prd.total > 0 && prd.done >= prd.total
                ? '<div class="muted">All milestones completed</div>'
                : '') +
            '<div class="doc-pills">' + docEntries.join('') + '</div>' +
            docViewerHtml +
          '</section>' +
          '<section class="card">' +
            '<div class="row-between">' +
              '<span class="section-title">Git Safety Net</span>' +
              '<span class="pill pill-' + escapeHtml(blastLevel) + '">' + escapeHtml(blastLevel.toUpperCase()) + '</span>' +
            '</div>' +
            '<div class="muted">' +
              (snap.isGitRepo && blast
                ? blast.changedFiles + ' file(s) · +' + blast.addedLines + ' / -' + blast.deletedLines
                : 'Git not initialized') +
            '</div>' +
            '<div class="muted">Latest snapshot: ' + escapeHtml(snap.snapshots[0] ? snap.snapshots[0].id : 'none') + '</div>' +
            '<div class="btn-grid">' +
              '<button type="button" class="btn btn-primary" data-action="createSnapshot" ' + (!snap.isGitRepo || isBusy ? 'disabled' : '') + '>Snapshot</button>' +
              '<button type="button" class="btn ' + (confirmRollback ? 'btn-danger' : 'btn-secondary') + '" id="btn-rollback" ' + (!snap.isGitRepo || snap.snapshots.length === 0 || isBusy ? 'disabled' : '') + '>' + rollbackLabel + '</button>' +
            '</div>' +
          '</section>' +
          renderRadarHtml() +
          renderSetupHtml(snap);

        bindListeners();
      }

      function bindListeners() {
        const refreshBtn = document.getElementById('btn-refresh');
        if (refreshBtn) {
          refreshBtn.addEventListener('click', function () { void refreshState(); });
        }

        const toggleBtn = document.getElementById('btn-ws-toggle');
        if (toggleBtn) {
          toggleBtn.addEventListener('click', function () {
            showWorkspacePicker = !showWorkspacePicker;
            render();
          });
        }

        const resetBtn = document.getElementById('btn-ws-reset');
        if (resetBtn) {
          resetBtn.addEventListener('click', function () {
            pinnedWorkspace = '';
            showWorkspacePicker = false;
            activeDoc = null;
            void refreshState();
          });
        }

        const loadBtn = document.getElementById('btn-ws-load');
        const wsInput = document.getElementById('input-ws-path');
        function loadWorkspace() {
          if (!wsInput) return;
          const candidate = wsInput.value.trim();
          if (candidate) {
            pinnedWorkspace = candidate;
            showWorkspacePicker = false;
            activeDoc = null;
            void refreshState();
          }
        }
        if (loadBtn) loadBtn.addEventListener('click', loadWorkspace);
        if (wsInput) {
          wsInput.addEventListener('keydown', function (event) {
            if (event.key === 'Enter') loadWorkspace();
          });
        }

        const rollbackBtn = document.getElementById('btn-rollback');
        if (rollbackBtn) {
          rollbackBtn.addEventListener('click', function () {
            if (!confirmRollback) {
              confirmRollback = true;
              render();
              return;
            }
            confirmRollback = false;
            void runAction('rollbackLatest');
          });
        }

        const closeDocBtn = document.getElementById('btn-close-doc');
        if (closeDocBtn) {
          closeDocBtn.addEventListener('click', function () {
            activeDoc = null;
            render();
          });
        }

        const scanWorkspaceBtn = document.getElementById('btn-scan-workspace');
        if (scanWorkspaceBtn) {
          scanWorkspaceBtn.addEventListener('click', function () { void runRadarScan('workspace'); });
        }

        const scanFixturesBtn = document.getElementById('btn-scan-fixtures');
        if (scanFixturesBtn) {
          scanFixturesBtn.addEventListener('click', function () { void runRadarScan('fixtures'); });
        }

        document.querySelectorAll('[data-action]').forEach(function (el) {
          el.addEventListener('click', function () {
            const action = el.getAttribute('data-action');
            if (action) {
              confirmRollback = false;
              void runAction(action);
            }
          });
        });

        document.querySelectorAll('[data-install-cmd]').forEach(function (el) {
          el.addEventListener('click', function () {
            const cmd = el.getAttribute('data-install-cmd');
            if (cmd) {
              statusNotice = { text: 'Run in terminal: ' + cmd, isError: false };
              render();
            }
          });
        });

        document.querySelectorAll('[data-open-doc]').forEach(function (el) {
          el.addEventListener('click', function () {
            const docName = el.getAttribute('data-open-doc');
            if (docName) void openDocument(docName);
          });
        });
      }

      function buildQuery(extra) {
        const params = new URLSearchParams();
        if (pinnedWorkspace) params.set('workspacePath', pinnedWorkspace);
        if (extra) {
          Object.keys(extra).forEach(function (key) {
            params.set(key, extra[key]);
          });
        }
        const qs = params.toString();
        return qs ? '?' + qs : '';
      }

      async function refreshState() {
        isBusy = true;
        render();
        try {
          const res = await fetch('/api/snapshot' + buildQuery());
          const data = await res.json();
          if (!res.ok) {
            statusNotice = { text: data.error || 'Failed to load snapshot.', isError: true };
          } else {
            currentSnapshot = data;
            statusNotice = null;
          }
        } catch (err) {
          statusNotice = { text: 'Refresh failed: ' + String(err), isError: true };
        } finally {
          isBusy = false;
          render();
        }
      }

      async function runAction(action) {
        isBusy = true;
        render();
        try {
          const res = await fetch('/api/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: action,
              workspacePath: pinnedWorkspace || undefined,
            }),
          });
          const data = await res.json();
          if (data.snapshot) {
            currentSnapshot = data.snapshot;
          }
          const warnSuffix = Array.isArray(data.warnings) && data.warnings.length > 0
            ? ' (' + data.warnings.join(' · ') + ')'
            : '';
          statusNotice = {
            text: (data.message || data.error || 'Action completed.') + warnSuffix,
            isError: !res.ok || data.ok === false,
          };
        } catch (err) {
          statusNotice = { text: 'Action failed: ' + String(err), isError: true };
        } finally {
          isBusy = false;
          render();
        }
      }

      async function runRadarScan(scope) {
        isBusy = true;
        render();
        try {
          const res = await fetch('/api/radar' + buildQuery({ scope: scope }));
          const data = await res.json();
          if (!res.ok) {
            statusNotice = { text: data.error || 'Radar scan failed.', isError: true };
          } else {
            radarReport = data;
          }
        } catch (err) {
          statusNotice = { text: 'Radar scan failed: ' + String(err), isError: true };
        } finally {
          isBusy = false;
          render();
        }
      }

      async function openDocument(name) {
        isBusy = true;
        render();
        try {
          const res = await fetch('/api/doc' + buildQuery({ name: name }));
          const data = await res.json();
          if (!res.ok) {
            statusNotice = { text: data.error || ('Could not open ' + name), isError: true };
          } else {
            activeDoc = { name: data.name, content: data.content };
          }
        } catch (err) {
          statusNotice = { text: 'Failed to open ' + name + ': ' + String(err), isError: true };
        } finally {
          isBusy = false;
          render();
        }
      }

      void refreshState();
    })();
  </script>
</body>
</html>
`;
}
