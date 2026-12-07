# Plan — Chantier C / F07: Polyglot Stack Detection & Workspace Quality Baseline (`2026-12-07`)

**Type:** `fix` / `test` / `docs`
**Branch:** `feat/f07-polyglot-workspace-baseline`
**References:** `docs/plan/20261206-plugin-stabilization/plan.md` (F07)

---

## Goal Description

Verify, harden, and expand test coverage for VibeGuard's F07 polyglot stack detection and workspace quality baseline (`stackRegistry.ts`, `gitignoreGenerator.ts`, `envGuard.ts`, `workspaceQuality.ts`, and `debugConfig.ts`).

## Design Decisions & Guardrails

- **No silent non-ENOENT failures in `detectWorkspaceStacks()`:** Log unexpected `readdir` errors (e.g. `EACCES`) via `console.warn` before falling back to `generic`, instead of swallowing all errors silently.
- **Dedicated `debugConfig.test.ts`:** Cover `detectWorkspaceStack()` (Node/Next/Vite/Python/fallback) and `writeLaunchConfig()` (`overwrite: false` vs `true`, `.vscode` directory creation).
- **Expanded `stackRegistry.test.ts` & `workspaceQuality.test.ts`:** Cover `detectWorkspaceStacks()` (FS + error logging), `.fsproj` detection, `hasWorkspaceQualityBaseline()`, `buildEditorConfig()` across non-Node stacks, and warning propagation for malformed `.vscode/*.json`.

---

## Proposed Changes

### Core Stack Detection (`src/core/stacks/`)

- **[MODIFY]** `src/core/stacks/stackRegistry.ts` — Log non-`ENOENT` `readdir` errors in `detectWorkspaceStacks()` via `console.warn`.

### Tests & Plan Sync (`src/core/stacks/`, `src/core/setup/`, `docs/plan/`)

- **[NEW]** `src/core/setup/debugConfig.test.ts` — Unit tests for `detectWorkspaceStack()` and `writeLaunchConfig()`.
- **[MODIFY]** `src/core/stacks/stackRegistry.test.ts` — Add tests for `detectWorkspaceStacks()`, `.fsproj` detection, and unexpected-error warning.
- **[MODIFY]** `src/core/setup/workspaceQuality.test.ts` — Add tests for `hasWorkspaceQualityBaseline()`, non-Node `buildEditorConfig()`, and malformed `.vscode/*.json` warning propagation.
- **[MODIFY]** `docs/plan/20261206-plugin-stabilization/plan.md` — Link F07 sub-plan document.

### `[DELETE]` / Cleanup

- Cleanup: None.

#### Execution Checklist

- [x] Create `feat/f07-polyglot-workspace-baseline` branch and persist F07 plan
- [x] Harden `detectWorkspaceStacks()` error logging in `src/core/stacks/stackRegistry.ts`
- [x] Add `src/core/setup/debugConfig.test.ts` and extend `stackRegistry.test.ts` & `workspaceQuality.test.ts`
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

- Run `applyQuality` / `buildPolyglotGitignore` (offline fallback + `.env*` protection) + `writeLaunchConfig` in a clean temporary polyglot sandbox repository and verify `.gitignore`, `.editorconfig`, `.vscode/settings.json`, `.vscode/extensions.json`, and `.vscode/launch.json`.
