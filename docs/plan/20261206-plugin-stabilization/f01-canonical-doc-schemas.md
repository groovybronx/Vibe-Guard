# Plan — Chantier C / F01: Canonical Doc Schemas & Structural Health Engine (`2026-12-06`)

**Type:** `feat` / `fix`
**Branch:** `feat/f01-canonical-doc-schemas`
**References:** `docs/plan/20261206-plugin-stabilization/plan.md` (F01)

---

## Goal Description

Upgrade VibeGuard's documentation health validation from a minimal `missing-section-headings` check into a deterministic per-file canonical schema engine (`PRD.md`, `docs/plan/*/plan.md`, `ARCHITECTURE.md`, `README.md`, `AGENTS.md`), fix all broken Markdown code fences and EN-only consistency in `plugin/skills/vibeguard-kickoff/SKILL.md`, surface structural warnings cleanly in `SessionStart` and MCP summary output, and lock template-to-schema alignment with a contract test.

## Design Decisions & Guardrails

- **Pure schema module (`src/core/docs/docSchemas.ts`):** Isolate canonical schema definitions, fenced-block stripping, structural validation, and broken workspace path detection so `docHealth.ts` stays concise and cycle-free.
- **Bilingual heading tolerance:** Recognize both English and French section headings on user projects while keeping VibeGuard's own templates English-only.
- **Backlog pollution detection:** Flag `prd-backlog-pollution` when `PRD.md` still has unchecked `- [ ]` tasks alongside an active `docs/plan/*/plan.md`, or when `PRD.md` contains bugfix/audit/remediation/PR review/maintenance headings with checkboxes.
- **Safe path reference checks:** Only inspect relative Markdown links and explicit inline code paths outside fenced code blocks, ignore generated build directories (`dist/`, `build/`, `.next/`, `out/`, `target/`, `coverage/`, `node_modules/`), and enforce `isPathWithinDirectory` before `fileExists`.

---

## Proposed Changes

### Documentation Engine (`src/core/docs/`)

- **[NEW]** `src/core/docs/docSchemas.ts` — Canonical schemas, `stripFencedCodeBlocks`, linear `stripHtmlComments`, `evaluateDocContentStatus`, `validateDocStructure`, and `formatDocStructureWarnings`.
- **[NEW]** `src/core/docs/docPathRefs.ts` — Balanced-parenthesis link parser, `extractWorkspacePathCandidates`, and fault-tolerant `findBrokenDocPathRefs`.
- **[MODIFY]** `src/core/docs/docHealth.ts` — Integrate `docSchemas.ts`, validate active `plan.md` (`activePlanWarnings`), check broken path refs on ready docs, and aggregate `structureWarningsCount`.
- **[MODIFY]** `src/core/docs/docHealth.test.ts` — Unit tests for all schemas, backlog pollution, path reference detection, and contract test against `plugin/skills/vibeguard-kickoff/SKILL.md`.

### Skill & Runtime Surfacing

- **[MODIFY]** `plugin/skills/vibeguard-kickoff/SKILL.md` — Add `Canonical File Roles` table, fix 4 broken code-fence blocks, and unify all 5 templates in English.
- **[MODIFY]** `src/core/plugin/hookHandlers.ts` & `src/core/plugin/hookHandlers.test.ts` — Surface concise `Doc structure warnings` in `handleSessionStart` when `structureWarningsCount > 0`.
- **[MODIFY]** `src/plugin/mcp/mcpServer.ts` & `src/plugin/mcp/mcpServer.test.ts` — Align `buildUnresolvedSnapshot` and show `Doc warnings` in `formatSnapshotSummary` when `> 0`.

#### Execution Checklist

- [x] Create `feat/f01-canonical-doc-schemas` branch and persist F01 mini-plan
- [x] Implement `src/core/docs/docSchemas.ts`
- [x] Integrate canonical schemas & broken path checks into `src/core/docs/docHealth.ts`
- [x] Fix `plugin/skills/vibeguard-kickoff/SKILL.md` code fences, roles table, and EN-only templates
- [x] Surface structural warnings in `src/core/plugin/hookHandlers.ts` and `src/plugin/mcp/mcpServer.ts`
- [x] Add unit & contract tests in `docHealth.test.ts`, `hookHandlers.test.ts`, and `mcpServer.test.ts`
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

- [x] Run `node plugin/dist/hook-runner.cjs SessionStart` against a clean sandbox with the 5 canonical templates (0 warnings)
- [x] Run `node plugin/dist/hook-runner.cjs SessionStart` against a drift sandbox (`PRD.md` backlog pollution, broken path ref in `ARCHITECTURE.md`, `plan.md` missing Verification) and verify exact warnings
