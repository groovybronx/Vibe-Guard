# Plan — Chantier C / F12: Self-Alignment, CI/CD, Sandbox Field Test & Rebranding Readiness (`2026-12-07`)

**Type:** `docs` / `ci` / `chore`
**Branch:** `docs/f12-self-alignment`
**References:** `docs/plan/20261206-plugin-stabilization/plan.md` (F12)

---

## Goal

Align VibeGuard's own repository documentation (`PRD.md`, `ARCHITECTURE.md`, `AGENTS.md`, `README.md`, `docs/plan/*/plan.md`) with its canonical schemas (`0` structural warnings), add runtime bundle smoke tests to `.github/workflows/ci.yml`, clean merged local branches, triage open Dependabot PRs, and run a full end-to-end field test of `plugin/` in a fresh sandbox repository.

## Design Decisions & Guardrails

- **Canonical Self-Alignment:**
  - `PRD.md` focuses exclusively on product framing, target workflow, and `REQ-*` requirements for the Antigravity Plugin (`plugin/`, `src/core/`, `src/plugin/`), removing obsolete `src/ide/` / `src/web/` references and historical milestone checklists.
  - `ARCHITECTURE.md` and `AGENTS.md` reflect the post-Chantier A/B/C single-surface Antigravity Plugin architecture (`esbuild` bundling, EN-only diagnostics, current `src/core/` and `src/plugin/` modules).
  - `README.md` uses an explicit GitHub Releases URL instead of `../../releases` so `docPathRefs` reports zero broken links.
  - `docs/plan/20261206-plugin-stabilization/plan.md` and `docs/plan/20261205-onevibe-rebranding/plan.md` include explicit `## Goal` headings.
- **CI Runtime Verification:**
  - `.github/workflows/ci.yml` executes lightweight runtime smoke checks on `plugin/dist/hook-runner.cjs` and `plugin/dist/mcp-server.cjs` in addition to `test -s`.
- **Safe Branch & PR Hygiene:**
  - Delete only local branches already merged into `main`; present open Dependabot PR triage recommendations to the user without mutating remote PRs without approval.

---

## Proposed Changes

- **[NEW]** `docs/plan/20261206-plugin-stabilization/f12-self-alignment.md` — F12 sub-plan.
- **[MODIFY]** `PRD.md`, `ARCHITECTURE.md`, `AGENTS.md`, `README.md` — Canonical self-alignment (`0` `structureWarningsCount`).
- **[MODIFY]** `docs/plan/20261206-plugin-stabilization/plan.md` & `docs/plan/20261205-onevibe-rebranding/plan.md` — Add `## Goal` headings and link F12 sub-plan.
- **[MODIFY]** `.github/workflows/ci.yml` — Add runtime smoke test for `hook-runner.cjs` and `mcp-server.cjs`.

#### Execution Checklist

- [x] Create `docs/f12-self-alignment` branch and persist F12 plan
- [x] Align `PRD.md`, `ARCHITECTURE.md`, `AGENTS.md`, `README.md`, and plan docs
- [x] Add CI runtime smoke checks and clean merged local branches
- [x] Run `typecheck`, `lint`, `test`, `build`, `graph-it`, self-inspection (`0` warnings), and sandbox field test

---

## Verification Plan

- `npm run typecheck && npm run lint && npm test && npm run build`
- `npx graph-it scan && npx graph-it tool scan_dead_code`
- Self-inspection via `inspectWorkspaceDocHealth` (`structureWarningsCount === 0`, `oversizedFiles.length === 0`)
- Full sandbox field test of `plugin/dist/hook-runner.cjs` (`SessionStart`, `PreToolUse`, `Stop`) and `plugin/dist/mcp-server.cjs` (`vibeguard_cockpit`, `initGit`, `applyQuality`, `setupLefthook`, `createSnapshot`)
