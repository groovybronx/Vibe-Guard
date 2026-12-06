# Plan — Chantier C / F02: Anti-Bloat & Code Hygiene Guardrails (`2026-12-06`)

**Type:** `feat` / `docs`
**Branch:** `feat/f02-anti-bloat-code-hygiene`
**References:** `docs/plan/20261206-plugin-stabilization/plan.md` (F02)

---

## Goal Description

Add deterministic anti-bloat and code hygiene guardrails across VibeGuard's documentation schema engine, workspace health inspection, lifecycle hooks (`SessionStart`, `Stop`), MCP summary, and workflow skills (`vibeguard-milestone`, `vibeguard-kickoff`):

1. Enforce `[DELETE]` / `Cleanup` accountability in `docs/plan/*/plan.md` whenever a plan expresses refactoring, replacement, removal, or migration intent (`plan-missing-cleanup-section`), with zero false positives on purely additive feature plans.
2. Detect oversized polyglot source files (`> 500 LOC`) via a dedicated, bounded, cycle-free module (`src/core/hygiene/codeHygiene.ts`) and surface non-blocking reminders in `SessionStart`, `Stop` (on modified source files only), and MCP `formatSnapshotSummary`.

## Design Decisions & Guardrails

- **Dedicated cycle-free module (`src/core/hygiene/codeHygiene.ts`):** Keep `docHealth.ts` and `hookHandlers.ts` lean by isolating the polyglot oversized-file scanner and formatter, reusing `IGNORED_SEGMENTS` from `src/core/git/blastRadius.ts` as the single source of truth.
- **Bounded polyglot scan:** Exclude test/spec files, `.d.ts` declarations, minified/bundled files, symlinks, and generated/vendor directories (`.venv`, `venv`, `__pycache__`, `target`, `out`, `vendor`, `.turbo`, `.nuxt`, `.svelte-kit`, `.cache`, `fixtures`, `generated`, `__generated__`). Enforce `maxFilesScanned = 500` and `maxFileBytes = 512 KiB`.
- **Zero-latency `PreToolUse`:** Pass `{ checkBrokenPaths: false, checkCodeHygiene: false }` in `handlePreToolUse` and `handleStop` so full-workspace hygiene walks only run in `SessionStart` / `inspectWorkspaceDocHealth`.
- **Conditional `plan-missing-cleanup-section`:** Only trigger when a `plan.md` signals refactoring/replacement/removal/migration without any `[DELETE]` marker, `Cleanup`/`Deletions`/`Removals` heading, or explicit `Cleanup: None` / `No deletions` declaration.

---

## Proposed Changes

### Code Hygiene & Schema Engine (`src/core/`)

- **[NEW]** `src/core/hygiene/codeHygiene.ts` — `DEFAULT_OVERSIZED_FILE_LINES` (`500`), `isSourceCodeFile`, `countSourceLines`, `inspectWorkspaceCodeHygiene`, `formatOversizedFilesSummary`.
- **[NEW]** `src/core/hygiene/codeHygiene.test.ts` — Unit tests for polyglot `> 500 LOC` detection, boundary handling, exclusions, symlink/error resilience, and bounded scanning.
- **[MODIFY]** `src/core/docs/docSchemas.ts` — Add `checkRefactorCleanup` and `plan-missing-cleanup-section` validation for `plan.md`.
- **[MODIFY]** `src/core/docs/docHealth.ts` — Add optional `codeHygiene` inspection (`options?.checkCodeHygiene !== false`) to `inspectWorkspaceDocHealth`.
- **[MODIFY]** `src/core/docs/docHealth.test.ts` — Tests for `plan-missing-cleanup-section` and `codeHygiene` integration.

### Hooks, MCP & Skills (`src/core/plugin/`, `src/plugin/mcp/`, `plugin/skills/`)

- **[MODIFY]** `src/core/plugin/hookHandlers.ts` & `src/core/plugin/hookHandlers.test.ts` — Surface `Code hygiene:` on `SessionStart`, disable full hygiene scan in `PreToolUse`/`Stop`, and emit `VibeGuard Hygiene Stop Check` when modified source files exceed 500 LOC (loop-free).
- **[MODIFY]** `src/plugin/mcp/mcpServer.ts` & `src/plugin/mcp/mcpServer.test.ts` — Align `buildUnresolvedSnapshot` and surface `Code hygiene:` in `formatSnapshotSummary`.
- **[MODIFY]** `plugin/skills/vibeguard-milestone/SKILL.md` — Document `[DELETE]` / `Cleanup` requirement for refactors/replacements, ~500 LOC modular split guidance, and dead-code/unused-export checks.
- **[MODIFY]** `plugin/skills/vibeguard-kickoff/SKILL.md` — Add `- **[DELETE]**` example line to the `docs/plan/<YYYYMMDD>-mvp/plan.md` template.

### `[DELETE]` / Cleanup

- Cleanup: None (purely additive guardrails on the post-F01 codebase; reuses `IGNORED_SEGMENTS` from `src/core/git/blastRadius.ts` without duplication).

#### Execution Checklist

- [x] Create `feat/f02-anti-bloat-code-hygiene` branch and persist F02 mini-plan
- [x] Implement `src/core/hygiene/codeHygiene.ts`
- [x] Add `plan-missing-cleanup-section` check in `src/core/docs/docSchemas.ts`
- [x] Integrate `codeHygiene` into `src/core/docs/docHealth.ts`
- [x] Surface hygiene guardrails in `src/core/plugin/hookHandlers.ts` and `src/plugin/mcp/mcpServer.ts`
- [x] Update `plugin/skills/vibeguard-milestone/SKILL.md` and `plugin/skills/vibeguard-kickoff/SKILL.md`
- [x] Add/update unit tests in `codeHygiene.test.ts`, `docHealth.test.ts`, `hookHandlers.test.ts`, and `mcpServer.test.ts`
- [x] Run `typecheck`, `lint`, `test`, `build`, `graph-it` dead-code scan, and sandbox E2E verification

---

## Verification Plan

### Automated Tests & Static Checks

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build`
- `graph-it scan && graph-it tool scan_dead_code`

### Manual / Sandbox Verification

- [x] Run `node plugin/dist/hook-runner.cjs SessionStart` against a clean sandbox (0 doc warnings, 0 code hygiene warnings)
- [x] Run `node plugin/dist/hook-runner.cjs SessionStart` against a drift/bloat sandbox (`refactor` `plan.md` without `[DELETE]`/`Cleanup`, plus `src/big.ts` with 520 LOC) and verify exact warnings
- [x] Run `node plugin/dist/hook-runner.cjs Stop` against the sandbox with `src/big.ts` modified (`continuationActive: false` vs `continuationActive: true`)
