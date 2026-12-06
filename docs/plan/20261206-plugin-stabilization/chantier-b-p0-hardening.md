# Chantier B — P0 Security, Performance, Version & Contract Hardening

**Type:** `fix` / `refactor`
**Branch:** `fix/audit-p0-hardening` (branched from `main` after Chantier A is merged)
**Goal:** Resolve all P0 security, performance, version-sync, cold-start, and contract-parity issues identified in the 2026-12-06 audit on the slimmed-down plugin codebase.

---

## Technical Changes

### B1 — P0-SEC-1: Safe `{staged_files}` Quoting in `lefthook.yml`

- **Files:** `src/core/setup/hooksGuard.ts`, `src/core/stacks/stackRegistry.ts`, `src/core/setup/hooksGuard.test.ts`, `lefthook.yml`
- **Design:**
  - Update `LefthookStackCommand.runCommand` templates to reference `"$@"` instead of interpolating `{staged_files}` inside single quotes.
  - Update `wrapCommandWithBinaryGuard` to emit `sh -c '... "$@"; ...' -- {staged_files}` (matching the safe pattern already used by `commit-msg`).
  - Regenerate the repo's `lefthook.yml`.
  - Add unit tests verifying generated commands safely handle filenames with `'`, spaces, and `$(...)`.

### B2 — P0-SEC-2: Harden `isDestructiveShellCommand`

- **Files:** `src/core/plugin/hookHandlers.ts`, `src/core/plugin/hookHandlers.test.ts`
- **Design:**
  - Match `git` invocations with optional leading global flags (e.g., `-C <path>`, `-c key=val`).
  - Detect refspec force-pushes (`+main`, `+HEAD:main`), `--force=true`, and bare `git reset --hard` (with or without `origin/...` or `HEAD~N`).
  - Add positive and negative unit tests (confirming `--force-with-lease` remains allowed).

### B3 — P0-SEC-3: User-Scoped Fallback Data Directory

- **Files:** `src/core/plugin/workspaceStore.ts`, `src/core/plugin/workspaceStore.test.ts`
- **Design:**
  - Replace the shared `path.join(os.tmpdir(), 'vibeguard-plugin-data')` fallback with a user-scoped directory (`path.join(os.homedir(), '.cache', 'vibeguard')`, falling back to `path.join(os.tmpdir(), \`vibeguard-plugin-data-${uid}\`)`if`homedir` is unavailable).

### B4 — P0-SEC-4: Shared Bounded & Symlink-Safe File Reader

- **Files:** `src/core/fs/fsHelpers.ts`, `src/core/plugin/hookHandlers.ts`, `src/core/cockpit/cockpitRadar.ts`
- **Design:**
  - Extract `readBoundedWorkspaceFile(workspaceRoot, relPath, maxBytes)` from `hookHandlers.ts` into `fsHelpers.ts` (`isPathWithinDirectory`, `lstat` symlink rejection, size check before `open(..., O_RDONLY | O_NOFOLLOW)`, inode verification, bounded read).
  - Use it in both `hookHandlers.ts` (`Stop` hook) and `cockpitRadar.ts` (`runWorkspaceRadarScan`).

### B5 — P0-SEC-5: MCP App HTML & CSP Hardening

- **Files:** `scripts/build-mcp-app.mjs`, `src/plugin/mcp/app/cockpitApp.ts`
- **Design:**
  - Escape `bundledJs.replace(/<\/script/gi, '<\\/script')` before embedding inside `<script>`.
  - Replace inline `style="width:${prd.percent}%"` in `cockpitApp.ts` with a CSP-safe native `<progress class="prd-progress" max="100" value="${clampedPercent}">` styled via `<style>`.

### B6 — P0-PERF-1: Eliminate Double Radar Scan & Split `cockpitService.ts`

- **Files:** `src/core/cockpit/cockpitRadar.ts`, `src/core/cockpit/cockpitSnapshot.ts`, `src/core/cockpit/cockpitActions.ts`, `src/core/cockpit/cockpitService.ts`
- **Design:**
  - Split `cockpitService.ts` (860 LOC) into:
    - `cockpitRadar.ts`: bounded Radar workspace scan + 30s per-workspace in-memory summary cache + explicit invalidation.
    - `cockpitSnapshot.ts`: `getCockpitSnapshot` accepting optional `{ radarScan?: WorkspaceRadarScanResult }` so callers never trigger a duplicate AST scan.
    - `cockpitActions.ts`: `COCKPIT_ACTION_NAMES` const tuple + `runCockpitAction` + shared `execute*` helpers, invalidating the Radar cache on `scanRadar`, `syncAgents`, and `rollbackLatest`.
    - `cockpitService.ts`: thin public re-export barrel preserving imports.

### B7 — P0-VER-1: Build-Injected Single-Source Version

- **Files:** `src/core/version.ts`, `package.json`, `scripts/build-mcp-app.mjs`, `src/plugin/mcp/mcpServer.ts`, `src/plugin/mcp/app/cockpitApp.ts`
- **Design:**
  - Create `src/core/version.ts` reading build-injected `__APP_VERSION__` (injected via `esbuild --define:__APP_VERSION__` from `package.json`) with a fallback reading `package.json` in Vitest.
  - Replace hardcoded `'0.13.0'` in `mcpServer.ts` and `'0.10.0'` in `cockpitApp.ts` with `APP_VERSION`, backed by a unit test asserting `APP_VERSION === package.json.version`.

### B8 — P0-CONTRACT-1: Single-Source Cockpit Action Parity Test

- **Files:** `src/core/cockpit/cockpitActions.ts`, `src/plugin/mcp/mcpServer.ts`, `src/plugin/mcp/app/cockpitApp.ts`, `src/plugin/mcp/mcpServer.test.ts`
- **Design:**
  - Derive `CockpitActionName` and `ACTION_ENUM` in `mcpServer.ts` directly from `COCKPIT_ACTION_NAMES`.
  - Add a contract test verifying every `SetupGuardActionTarget` mapped by `cockpitApp.ts` and every `COCKPIT_ACTION_NAMES` entry is accepted by `mcpServer.ts`.

### B9 — P0-MCP-COLDSTART (Option A): Human-Triggered Cold-Start Workspace Selection

- **Files:** `src/plugin/mcp/mcpServer.ts`, `src/plugin/mcp/mcpServer.test.ts`
- **Design:**
  - Keep model-callable `vibeguard_cockpit` strictly confined to `trustedRoots`.
  - Allow app-only `vibeguard_app_refresh` (`allowUserSelectedPath: true`) to accept an existing directory strictly inside `os.homedir()` (canonicalized via `realpath`), rejecting `os.homedir()` itself, filesystem root, `pluginRoot`, and sensitive hidden directories (`.ssh`, `.aws`, `.gnupg`, `.config`, `.kube`, `.gemini`, `.npm`, `.git`), then persisting it to `workspaces.json`.
  - Add unit tests covering valid home subdirectory, blocked `~/.ssh`, blocked `/etc`, and blocked model-side `vibeguard_cockpit` out-of-root call.

### B10 — P0-BUG-1: Monorepo Git Detection, Cooldown Lock & Rollback Alignment

- **Files:** `src/core/docs/docHealth.ts`, `src/core/plugin/hookHandlers.ts`, `src/core/git/snapshotManager.ts`
- **Design:**
  - Align `docHealth.ts` Git detection with `new GitClient(workspaceRoot).isRepository()` for monorepo subdirectories.
  - Move `readCooldownState` inside `withFileLock` in `tryAutoSnapshotWithCooldown`.
  - In `SnapshotManager.rollbackToSnapshot`, run `git reset --quiet` after `checkout <ref> -- .` so `.git/index` stays clean, and update JSDoc + tests to document post-snapshot untracked file preservation accurately.

---

## Verification Gates

- [x] `graph-it scan && graph-it tool scan_dead_code` → 0 cycles, 0 unused symbols in `src/`.
- [x] `npm run typecheck && npm run lint && npm test && npm run build` → all pass.
