# Remediation Plan — PR #19 Qodo Code Review (2026-12-05)

> **Branch:** `fix/code-audit-remediation`
> **Rule:** Wait for explicit user approval before modifying application code.

## Scoped Tasks

- [x] **1. Git & Snapshot Reliability** (`src/core/git/gitClient.ts`, `src/core/git/blastRadius.ts`, `src/core/git/snapshotManager.ts`)
  - Propagate `getNumstatDiff()`, `getUntrackedFiles()`, and `getDirtyFiles()` failures instead of returning empty arrays.
  - Surface unavailable/error state in `analyzeBlastRadius()` instead of reporting `safe`.
  - Abort `rollbackToSnapshot()` if `pre-rollback-backup` creation fails.
- [x] **2. Ownership-Aware File Locking** (`src/core/fs/fsHelpers.ts`)
  - Write a unique owner token into lock files, throw on timeout if `!lockHandle`, and unlink in `finally` only when acquired by the current holder.
  - Add unit tests for timeout and overlapping operations across the stale threshold.
- [x] **3. Cockpit, Radar & Symlink Confinement** (`src/core/cockpit/cockpitService.ts`, `src/core/radar/analyzer.ts`)
  - Catch/report per-file Radar read failures in `getCockpitSnapshot()` without aborting the snapshot.
  - Validate destination and parent directory symlink resolution (`realpath`) in shared setup actions.
  - Protect `onRuleError` callback invocation in `analyzer.ts` with `try/catch` + fallback logging.
- [x] **4. MCP Server & Web Preview Security** (`src/plugin/mcp/mcpServer.ts`, `src/web/server.ts`, `src/web/server.test.ts`)
  - Fail closed in `resolveWorkspaceContext()` when `trustedRoots` is empty and never persist unauthorized paths.
  - Bind `DEFAULT_HOST` to `127.0.0.1`, validate `Host` header, and require `Content-Type: application/json` + `Origin` (or per-process token) on `POST` requests.
  - Add tests for cross-origin, wrong-`Host`, and `text/plain` requests.
- [x] **5. IDE Watcher Diagnostic Persistence** (`src/ide/watchers/radarWatcher.ts`)
  - Cancel pending debounced work on document close without clearing persisted workspace diagnostics.

## Verification

- [x] `npm run typecheck`
- [x] `npm run lint`
- [x] `npm test`
- [x] `npm run build`
