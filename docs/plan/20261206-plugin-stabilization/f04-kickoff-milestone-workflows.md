# Plan — Chantier C / F04: Kickoff & Milestone Workflows (`2026-12-07`)

**Type:** `docs` / `test` / `fix`
**Branch:** `feat/f04-kickoff-milestone-workflows`
**References:** `docs/plan/20261206-plugin-stabilization/plan.md` (F04)

---

## Goal Description

Validate and align VibeGuard's end-to-end workflow from an empty folder to canonical project framing (`vibeguard-kickoff`) and plan-first milestone execution (`/plan` + `vibeguard-milestone`), ensuring `plugin/rules/AGENTS.md`, `plugin/skills/vibeguard-kickoff/SKILL.md`, `plugin/skills/vibeguard-milestone/SKILL.md`, `plugin/plugin.json`, and the lifecycle hooks work seamlessly together without drift.

## Design Decisions & Guardrails

- **Preserve canonical template contract:** Keep all 5 outer fenced code blocks in `plugin/skills/vibeguard-kickoff/SKILL.md` (`PRD.md`, `plan.md`, `ARCHITECTURE.md`, `README.md`, `AGENTS.md`) balanced and passing `validateDocStructure`.
- **Close kickoff-to-milestone gaps:** Explicitly cover `skeleton` `PRD.md` in `plugin/rules/AGENTS.md` and `vibeguard-milestone/SKILL.md` Step 1, and clarify conditional branching (only when `origin` is configured) plus `docs/plan/<YYYYMMDD>-mvp/plan.md` -> `/plan` handoff in `vibeguard-kickoff/SKILL.md` Step 5.
- **Keep `plugin.json` aligned:** Update `suggestedPrompts` so it references `docs/plan/` milestones rather than legacy `PRD.md` milestones.

---

## Proposed Changes

### Rules, Skills & Manifest (`plugin/`)

- **[MODIFY]** `plugin/rules/AGENTS.md` — Trigger `vibeguard-kickoff` when `PRD.md` or `ARCHITECTURE.md` is missing or still a skeleton.
- **[MODIFY]** `plugin/skills/vibeguard-kickoff/SKILL.md` — Clarify Step 5 transition (conditional feature branch when `origin` is configured, and refining `docs/plan/<YYYYMMDD>-mvp/plan.md` or creating a scoped milestone plan with `/plan` + `vibeguard-milestone`).
- **[MODIFY]** `plugin/skills/vibeguard-milestone/SKILL.md` — Add guardrail in Step 1 to run `vibeguard-kickoff` first if `PRD.md` or `ARCHITECTURE.md` is missing or skeleton.
- **[MODIFY]** `plugin/plugin.json` — Update `suggestedPrompts` (`"Plan the next milestone in docs/plan/ with /plan"`).

### Tests & Plan Sync (`src/core/plugin/`, `docs/plan/`)

- **[MODIFY]** `src/core/plugin/hookHandlers.test.ts` — Add an end-to-end F04 workflow test covering `empty-folder` -> 5 canonical docs -> `needs-setup` -> `in-progress` -> `Stop` check -> `ready-for-release`.
- **[MODIFY]** `docs/plan/20261206-plugin-stabilization/plan.md` — Link F04 plan document.

### `[DELETE]` / Cleanup

- Cleanup: None.

#### Execution Checklist

- [x] Create `feat/f04-kickoff-milestone-workflows` branch and persist F04 plan
- [x] Align `plugin/rules/AGENTS.md`, `plugin/skills/vibeguard-kickoff/SKILL.md`, `plugin/skills/vibeguard-milestone/SKILL.md`, and `plugin/plugin.json`
- [x] Add end-to-end F04 workflow test in `src/core/plugin/hookHandlers.test.ts`
- [x] Run `typecheck`, `lint`, `test`, `build`, and `graph-it` dead-code scan
- [x] Verify built `plugin/dist/hook-runner.cjs` end-to-end in a clean sandbox repository

---

## Verification Plan

### Automated Tests & Static Checks

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build`
- `graph-it scan && graph-it tool scan_dead_code`

### Manual / Sandbox Verification

- [x] Run `node plugin/dist/hook-runner.cjs` (`SessionStart`, `PreToolUse`, `Stop`) across a fresh `/tmp` sandbox progressing from `empty-folder` -> 5 canonical docs (`needs-setup`) -> baseline setup (`in-progress`) -> code edit without plan update (`Stop` continuation) -> 100% plan completion (`ready-for-release`).
