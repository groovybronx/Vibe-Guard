# Plan — Chantier C / F10: Real-Time Vibecoding Radar & Polyglot AGENTS.md Sync (`2026-12-07`)

**Type:** `fix` / `refactor` / `test` / `docs`
**Branch:** `feat/f10-radar-and-agents-sync`
**References:** `docs/plan/20261206-plugin-stabilization/plan.md` (F10)

---

## Goal Description

Harden and verify VibeGuard's F10 modules (`src/core/radar/` and `src/core/agents/`) and their Cockpit integration (`src/core/cockpit/cockpitActions.ts`), ensuring deterministic bounded scanning, accurate comment filtering, clean module boundaries, and thorough unit + sandbox verification.

## Design Decisions & Guardrails

- **Deterministic Bounded Radar Scan (`src/core/radar/analyzer.ts`):**
  - Sort collected workspace-relative file paths (`results.sort()`) in `collectWorkspaceRadarFiles` so truncation at `MAX_COCKPIT_RADAR_FILES` (`200`) in `cockpitRadar.ts` is deterministic across filesystems and runs.
- **Radar Rules (`src/core/radar/rules/`):**
  - Ignore lines inside multi-line `/* ... */` block comments (even without leading `*`) in `checkClientEnvExposure` without breaking valid expressions or single-line/destructuring detections.
  - Lock down edge cases in `checkCostLoops` (nested async helper inside `useEffect`, partial syntax with `errorRecovery`) via unit tests.
- **Polyglot `AGENTS.md` Sync (`src/core/agents/agentsSync.ts` & `src/core/cockpit/cockpitActions.ts`):**
  - Move and export `extractExistingLearnedRules` and `mergeLearnedRules` from `cockpitActions.ts` into `agentsSync.ts` so all `AGENTS.md` sync domain logic lives in `src/core/agents/`.
  - Add unit tests in `agentsSync.test.ts` and `ruleTracker.test.ts` covering learned rule merging (`max(count)`), orphan `VIBEGUARD:START` markers (non-destructive append), and invalid/unknown `ruleTracker` events.

---

## Proposed Changes

### Code & Tests

- **[NEW]** `docs/plan/20261206-plugin-stabilization/f10-radar-and-agents-sync.md` — F10 sub-plan.
- **[MODIFY]** `docs/plan/20261206-plugin-stabilization/plan.md` — Link F10 sub-plan document.
- **[MODIFY]** `src/core/radar/analyzer.ts` & `src/core/radar/radar.test.ts` — Deterministic path sorting and expanded Radar rule tests.
- **[MODIFY]** `src/core/radar/rules/clientEnvExposure.ts` — Multi-line `/* ... */` block comment masking/skipping.
- **[MODIFY]** `src/core/agents/agentsSync.ts`, `src/core/cockpit/cockpitActions.ts`, `src/core/agents/agentsSync.test.ts`, & `src/core/agents/ruleTracker.test.ts` — Consolidate learned-rule helpers in `agentsSync.ts` and expand unit tests.

### `[DELETE]` / Cleanup

- Cleanup: Remove private `extractExistingLearnedRules` / `mergeLearnedRules` definitions from `src/core/cockpit/cockpitActions.ts` once moved to `src/core/agents/agentsSync.ts`.

#### Execution Checklist

- [x] Create `feat/f10-radar-and-agents-sync` branch and persist F10 plan
- [x] Harden `analyzer.ts` and `clientEnvExposure.ts`, and expand `radar.test.ts`
- [x] Move learned-rule helpers to `agentsSync.ts` and expand `agentsSync.test.ts` / `ruleTracker.test.ts`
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

- In a temporary Git repository, verify deterministic bounded Radar scanning (`> 200` files) with `clientEnv` + `costLoops` findings and non-destructive `syncAgents` on an `AGENTS.md` containing manual rules and an existing managed block.
