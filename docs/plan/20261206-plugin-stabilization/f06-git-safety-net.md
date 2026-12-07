# Plan — Chantier C / F06: Git Safety Net: Blast Radius, Isolated Snapshots & Rollback (`2026-12-07`)

**Type:** `fix` / `test` / `docs`
**Branch:** `feat/f06-git-safety-net`
**References:** `docs/plan/20261206-plugin-stabilization/plan.md` (F06)

---

## Goal Description

Verify, harden, and cover with unit and sandbox tests VibeGuard's Git Safety Net (`GitClient`, `analyzeBlastRadius`, and `SnapshotManager`): isolated `refs/vibeguard/snapshots/*`, auto-snapshot + pruning, and safe rollback with `pre-rollback-backup`.

## Design Decisions & Guardrails

- **Fallback Git identity in `GitClient.initRepository()`:** Mirror `SnapshotManager`'s fallback (`-c commit.gpgsign=false` + `GIT_AUTHOR_*`/`GIT_COMMITTER_*` env fallback when global `user.name`/`user.email` are unset) so fresh-environment initialization never fails for vibecoders.
- **Verify target ref existence before `pre-rollback-backup`:** In `SnapshotManager.rollbackToSnapshot(ref)`, verify `git rev-parse --verify --quiet <ref>^{commit}` before creating `pre-rollback-backup` so rolling back to a missing or deleted snapshot ref does not pollute `refs/vibeguard/snapshots/*`.
- **Accurate Cockpit empty-snapshot message:** Update `cockpitActions.ts` to report `'Working tree has no uncommitted changes to snapshot.'` (instead of `'Working tree has no tracked changes to snapshot.'`) since snapshots capture both tracked and untracked non-ignored files.
- **Unit & sandbox coverage:** Add dedicated `src/core/git/gitClient.test.ts`, extend `src/core/git/snapshotManager.test.ts` for missing-ref rollback, and verify the built plugin (`plugin/`) end-to-end in a clean temporary sandbox repository.

---

## Proposed Changes

### Core Git Safety Net (`src/core/git/`, `src/core/cockpit/`)

- **[MODIFY]** `src/core/git/gitClient.ts` — Add `-c commit.gpgsign=false` and fallback author/committer environment variables in `initRepository()` when `git commit` fails without global Git identity.
- **[MODIFY]** `src/core/git/snapshotManager.ts` — Verify `<ref>^{commit}` exists via `rev-parse --verify --quiet` before creating `pre-rollback-backup` in `rollbackToSnapshot()`.
- **[MODIFY]** `src/core/cockpit/cockpitActions.ts` — Align the `createSnapshot` no-op message with actual snapshot behavior.

### Tests & Plan Sync (`src/core/git/`, `docs/plan/`)

- **[NEW]** `src/core/git/gitClient.test.ts` — Cover `initRepository()` (with/without global Git config, existing vs missing `.gitignore`), `isRepository()`, `hasCommits()`, `getNumstatDiff()`, `getUntrackedFiles()`, `getDirtyFiles()`, `getCurrentBranch()`, and `hasRemoteOrigin()`.
- **[MODIFY]** `src/core/git/snapshotManager.test.ts` — Assert `rollbackToSnapshot()` on a non-existent `refs/vibeguard/snapshots/*` ref fails cleanly without creating a `pre-rollback-backup` snapshot.
- **[MODIFY]** `docs/plan/20261206-plugin-stabilization/plan.md` — Link F06 sub-plan document.

### `[DELETE]` / Cleanup

- Cleanup: None.

#### Execution Checklist

- [x] Create `feat/f06-git-safety-net` branch and persist F06 plan
- [x] Harden `GitClient.initRepository()` and `SnapshotManager.rollbackToSnapshot()`
- [x] Align Cockpit `createSnapshot` no-op message
- [x] Add `src/core/git/gitClient.test.ts` and extend `src/core/git/snapshotManager.test.ts`
- [x] Run `typecheck`, `lint`, `test`, `build`, `graph-it`, and end-to-end sandbox verification

---

## Verification Plan

### Automated Tests & Static Checks

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build`
- `graph-it scan && graph-it tool scan_dead_code`

### Sandbox End-to-End Verification

- Create a temporary Git repository outside `Vibe-Guard`, exercise `GitClient.initRepository()`, `analyzeBlastRadius()`, `hook-runner.cjs` `PreToolUse` auto-snapshot + pruning, manual `SnapshotManager.createSnapshot('manual')`, and `rollbackToSnapshot()` with `pre-rollback-backup`, confirming `HEAD`, `main`, and `.git/index` remain untouched.
