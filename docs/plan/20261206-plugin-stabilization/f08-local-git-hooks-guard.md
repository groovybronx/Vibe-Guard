# Plan — Chantier C / F08: Local Git Hooks Guard (Lefthook + Gitleaks + Conventional Commits) (`2026-12-07`)

**Type:** `test` / `docs`
**Branch:** `feat/f08-local-git-hooks-guard`
**References:** `docs/plan/20261206-plugin-stabilization/plan.md` (F08)

---

## Goal Description

Verify and expand unit and sandbox test coverage for VibeGuard's F08 Local Git Hooks Guard (`src/core/setup/hooksGuard.ts`): safe `{staged_files}` quoting, graceful degradation when `gitleaks` or `lefthook` are absent, Conventional Commits `commit-msg` enforcement, and OS-specific install hints.

## Design Decisions & Guardrails

- **No production changes needed if behavior is already sound:** `hooksGuard.ts` already passes `{staged_files}` outside `sh -c '...' -- {staged_files}` via `"$@"`, skips missing binaries gracefully via `command -v`, and provides `darwin`/`win32`/Linux install hints.
- **Close remaining test gaps in `hooksGuard.test.ts`:**
  - `getInstallHintsForPlatform()` for `win32` and `linux`
  - `hasLefthookConfig()` detection of `.lefthook.yml` dotfile
  - `stage_fixed: true` emission for auto-fixable stack commands
  - `installLefthookHooks()` success and failure handling
  - Runtime skip branch when `requiredBinary` is missing

---

## Proposed Changes

### Tests & Plan Sync (`src/core/setup/`, `docs/plan/`)

- **[NEW]** `docs/plan/20261206-plugin-stabilization/f08-local-git-hooks-guard.md` — F08 sub-plan.
- **[MODIFY]** `docs/plan/20261206-plugin-stabilization/plan.md` — Link F08 sub-plan document.
- **[MODIFY]** `src/core/setup/hooksGuard.test.ts` — Add tests for `win32`/`linux` install hints, `.lefthook.yml`, `stage_fixed: true`, `installLefthookHooks()`, and missing-binary graceful skip.

### `[DELETE]` / Cleanup

- Cleanup: None.

#### Execution Checklist

- [x] Create `feat/f08-local-git-hooks-guard` branch and persist F08 plan
- [x] Expand `src/core/setup/hooksGuard.test.ts`
- [x] Run `typecheck`, `lint`, `test`, `build`, `graph-it`, and sandbox verification

---

## Verification Plan

### Automated Tests & Static Checks

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build`
- `graph-it scan && graph-it tool scan_dead_code`

### Sandbox End-to-End Verification

- Generate `lefthook.yml` in a temporary Git repository via `writeLefthookConfig()`, run `lefthook install` and test `commit-msg` (rejecting non-Conventional Commit, accepting Conventional Commit) and `pre-commit` on a staged file with spaces in its name.
