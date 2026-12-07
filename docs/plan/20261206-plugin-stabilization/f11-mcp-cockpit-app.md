# Plan — Chantier C / F11: MCP Server & Unified Cockpit MCP App (`2026-12-07`)

**Type:** `fix` / `refactor` / `test` / `docs`
**Branch:** `feat/f11-mcp-cockpit-app`
**References:** `docs/plan/20261206-plugin-stabilization/plan.md` (F11)

---

## Goal Description

Harden and modularize VibeGuard's F11 MCP Server (`src/plugin/mcp/mcpServer.ts`) and Unified Cockpit MCP App (`src/plugin/mcp/app/cockpitApp.ts`), fixing first-launch `process.cwd()` fallback and UI error visibility gaps, bringing all source files under the 500-LOC hygiene threshold, and verifying the built bundle end-to-end in a clean sandbox.

## Design Decisions & Guardrails

- **First-Launch Workspace Resolution (`src/plugin/mcp/workspaceResolution.ts`):**
  - Extract workspace resolution, home-directory validation (`validateUserSelectedHomeWorkspace`, `isSensitiveHomePath`), unresolved snapshot construction, and text summary formatting out of `mcpServer.ts` into `workspaceResolution.ts`.
  - Guard the `process.cwd()` fallback so it never auto-selects `homeDir` or any sensitive home subdirectory when an MCP host spawns `mcp-server.cjs` from `~`.
  - Log `listRoots()` failures to `process.stderr` instead of silently swallowing them.
- **Cockpit UI Rendering & Error Visibility (`src/plugin/mcp/app/cockpitRenderer.ts` & `cockpitApp.ts`):**
  - Extract pure HTML rendering helpers (`escapeHtml`, `formatCompactPath`, `buildFileUri`, `renderSetupHtml`, `renderCockpitHtml`) into `cockpitRenderer.ts` so `cockpitApp.ts` stays concise and rendering is unit-testable.
  - Surface `snap.errorMessage` in `statusNotice` (and clear rejected `pinnedWorkspace`) when `vibeguard_app_refresh` rejects a user-entered path, and report explicit errors if `structuredContent` is malformed in `refreshState()` or `runAction()`.
- **EN-Only & CSP-Safe Bundle:**
  - Preserve strict EN-only copy and zero external scripts, styles, fonts, or inline event handlers in `plugin/dist/cockpit-app.html`.

---

## Proposed Changes

### Code & Tests

- **[NEW]** `docs/plan/20261206-plugin-stabilization/f11-mcp-cockpit-app.md` — F11 sub-plan.
- **[MODIFY]** `docs/plan/20261206-plugin-stabilization/plan.md` — Link F11 sub-plan document.
- **[NEW]** `src/plugin/mcp/workspaceResolution.ts` — Extracted workspace resolution & formatting module.
- **[MODIFY]** `src/plugin/mcp/mcpServer.ts` — Delegate workspace resolution & formatting to `workspaceResolution.ts`.
- **[NEW]** `src/plugin/mcp/app/cockpitRenderer.ts` — Pure HTML rendering helpers for the Cockpit MCP App.
- **[MODIFY]** `src/plugin/mcp/app/cockpitApp.ts` — Use `cockpitRenderer.ts`, surface `errorMessage` on rejected workspace paths, and handle invalid `structuredContent`.
- **[NEW]** `src/plugin/mcp/app/cockpitRenderer.test.ts` — Unit tests for Cockpit HTML rendering, XSS escaping, Setup Guard accordions, and error states.
- **[MODIFY]** `src/plugin/mcp/mcpServer.test.ts` & `src/core/cockpit/cockpitService.test.ts` — Test `cwd === homeDir` fallback rejection, real built `cockpit-app.html` CSP hygiene + `VIBEGUARD_APP_HTML`, and missing `cockpitActions` edge cases.

### `[DELETE]` / Cleanup

- Cleanup: Remove extracted workspace resolution and rendering helpers from `mcpServer.ts` and `cockpitApp.ts` once moved to `workspaceResolution.ts` and `cockpitRenderer.ts`.

#### Execution Checklist

- [x] Create `feat/f11-mcp-cockpit-app` branch and persist F11 plan
- [x] Extract `workspaceResolution.ts` and harden `mcpServer.ts`
- [x] Extract `cockpitRenderer.ts` and fix UI error handling in `cockpitApp.ts`
- [x] Add `cockpitRenderer.test.ts` and expand `mcpServer.test.ts` / `cockpitService.test.ts`
- [x] Run `typecheck`, `lint`, `test`, `build`, `graph-it`, and sandbox verification

---

## Verification Plan

### Automated Tests & Static Checks

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build`
- `npx graph-it scan && npx graph-it tool scan_dead_code`

### Sandbox End-to-End Verification

- Spawn the built `plugin/dist/mcp-server.cjs` over stdio in a temporary sandbox Git repository, verify `initialize`, `resources/read` (`ui://vibeguard/cockpit.html`), `vibeguard_cockpit`, `vibeguard_app_refresh`, and `vibeguard_app_action` (`createSnapshot`).
