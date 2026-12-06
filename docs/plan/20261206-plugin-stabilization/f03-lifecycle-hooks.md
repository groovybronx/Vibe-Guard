# Plan — Chantier C / F03: Lifecycle Hooks (`SessionStart`, `PreToolUse`, `Stop`) (`2026-12-06`)

**Type:** `feat` / `refactor` / `docs`
**Branch:** `feat/f03-lifecycle-hooks`
**References:** `docs/plan/20261206-plugin-stabilization/plan.md` (F03)

---

## Goal Description

Harden and modularize VibeGuard's lifecycle hooks (`SessionStart`, `PreToolUse`, `Stop`) across `src/core/plugin/` and `src/plugin/hookRunner.ts`:

1. Decompose the 929-LOC `src/core/plugin/hookHandlers.ts` monolith into clean, single-responsibility modules under 500 LOC (`shellCommandGuard.ts`, `hookCooldown.ts`, `hookHandlers.ts`).
2. Eliminate noisy `PRD.md` prompts and redundant `PreToolUse` workspace scans by introducing a 1h per-workspace cooldown and direct `PRD.md` status evaluation.
3. Harden destructive shell command detection (`shellCommandGuard.ts`) with quote-aware segment splitting, single-quote-aware command substitution extraction, unified wrapper/interpreter unwrapping for `rm` and `git`, and expanded destructive command coverage.
4. Ensure accurate phase/progress injection on `SessionStart` (all 5 phases including `needs-setup` and `skeleton` docs), loop-free `Stop` checks (`executionNum > 0`, `error`), and flexible event normalization in `hookRunner.ts`.

## Design Decisions & Guardrails

- **Zero `PreToolUse` workspace walk:** Check `PRD.md` directly via `readFileIfExists` + `evaluateDocContentStatus` instead of running `inspectWorkspaceDocHealth`.
- **Calibrated cooldowns:** Keep auto-snapshot cooldown at 2 minutes (`120_000` ms) and apply a 1-hour (`3_600_000` ms) per-workspace cooldown to both missing-`PRD.md` and default-branch reminders via atomic lock-protected `withCooldownSlot`.
- **Quote-aware shell parsing:** Split segments on `&&`, `||`, `;`, `|`, and `\n` only outside quotes, and never extract `$(...)` or `` `...` `` from inside single-quoted literals.
- **Strict loop prevention in `Stop`:** Return `{ decision: 'allow' }` whenever `continuationActive === true`, `executionNum > 0`, `terminationReason !== 'NO_TOOL_CALL'`, `fullyIdle === false`, `error` is non-empty, or `dirtyFiles` is empty.

---

## Proposed Changes

### Core Plugin Modules (`src/core/plugin/`)

- **[NEW]** `src/core/plugin/shellCommandGuard.ts` — Quote-aware segment splitting, command substitution extraction, unified wrapper/shell unwrapping, and destructive `rm`/`git` detection (`isDestructiveShellCommand`).
- **[NEW]** `src/core/plugin/shellCommandGuard.test.ts` — Unit tests for quoted false positives, multi-line bypasses, wrapped `rm`/`git`, catastrophic `rm`, `git push --delete`, `git clean -fd`, `git checkout -- .`, and `git restore .`.
- **[NEW]** `src/core/plugin/hookCooldown.ts` — Shared atomic per-workspace cooldown helper (`withCooldownSlot`, `DEFAULT_AUTOSNAPSHOT_COOLDOWN_MS`, `DEFAULT_REMINDER_COOLDOWN_MS`).
- **[MODIFY]** `src/core/plugin/hookHandlers.ts` — Refactor to `< 500` LOC using `shellCommandGuard.ts` and `hookCooldown.ts`; enrich `SessionStart` (`needs-setup`, `skeleton` docs, active plan without checkboxes); add `PRD.md` 1h cooldown & direct `PRD.md` check in `PreToolUse`; harden `Stop` loop guards and `docs/plan/**/*.md` detection.
- **[MODIFY]** `src/core/plugin/hookHandlers.test.ts` — Add tests for `SessionStart` (`needs-setup`, `skeleton`), `PreToolUse` `PRD.md` cooldown & concurrency, and `Stop` loop-free guards (`executionNum`, `error`, sub-plans).

### Runner & Documentation (`src/plugin/`, `README.md`, `docs/plan/`)

- **[MODIFY]** `src/plugin/hookRunner.ts` — Export `normalizeHookEventName` and `runHookFromRawInput`, fallback to `parsed.hookEventName`, guard CLI `main()` with `require.main === module`.
- **[NEW]** `src/plugin/hookRunner.test.ts` — Unit tests for event normalization, `hookEventName` fallback, malformed JSON, unknown events, and fail-open error handling.
- **[MODIFY]** `README.md` — Sync Lifecycle Hooks section (`SessionStart`, `PreToolUse`, `Stop`).
- **[MODIFY]** `docs/plan/20261206-plugin-stabilization/plan.md` — Link F03 mini-plan.

### `[DELETE]` / Cleanup

- Extract shell command parsing and cooldown state management out of `src/core/plugin/hookHandlers.ts` (929 LOC → `< 500` LOC), remove redundant `inspectWorkspaceDocHealth` call in `handlePreToolUse`, and eliminate duplicated `claimCooldownSlot`/`releaseCooldownSlot` boilerplate.

#### Execution Checklist

- [x] Create `feat/f03-lifecycle-hooks` branch and persist F03 mini-plan
- [x] Extract `src/core/plugin/shellCommandGuard.ts`
- [x] Extract `src/core/plugin/hookCooldown.ts`
- [x] Refactor and harden `src/core/plugin/hookHandlers.ts` (`< 500` LOC)
- [x] Harden `src/plugin/hookRunner.ts`
- [x] Write/update unit tests (`shellCommandGuard.test.ts`, `hookRunner.test.ts`, `hookHandlers.test.ts`) and sync `README.md`
- [x] Run `typecheck`, `lint`, `test`, `build`, `graph-it` dead-code scan, and sandbox E2E verification

---

## Verification Plan

### Automated Tests & Static Checks

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build`
- `wc -l src/core/plugin/hookHandlers.ts src/core/plugin/shellCommandGuard.ts src/core/plugin/hookCooldown.ts`
- `graph-it scan && graph-it tool scan_dead_code`

### Manual / Sandbox Verification

- [x] Run `node plugin/dist/hook-runner.cjs session-start` / `SessionStart` on `empty-folder`, `needs-setup`, and `in-progress` sandboxes
- [x] Run `node plugin/dist/hook-runner.cjs pre-tool-use` without `PRD.md` (1st edit → `ask`, 2nd edit → `allow`)
- [x] Run `node plugin/dist/hook-runner.cjs pre-tool-use` on destructive vs safe shell commands (`force_ask` vs `allow`)
- [x] Run `node plugin/dist/hook-runner.cjs stop` on dirty git sandbox (`continue` on 1st call; `allow` on `continuationActive: true`, `executionNum: 1`, `error`)
