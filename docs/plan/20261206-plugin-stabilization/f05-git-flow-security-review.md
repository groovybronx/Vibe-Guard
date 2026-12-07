# Plan — Chantier C / F05: Git Flow & Pre-PR Security Review Skills (`2026-12-07`)

**Type:** `docs` / `fix` / `test`
**Branch:** `feat/f05-git-flow-security-review`
**References:** `docs/plan/20261206-plugin-stabilization/plan.md` (F05)

---

## Goal Description

Validate, fix, and align the two F05 workflow skills (`vibeguard-git-flow` and `vibeguard-security-review`) with VibeGuard's actual rules and hook behavior, and add automated contract tests covering all plugin skills (`plugin/skills/*/SKILL.md`) so frontmatter, Markdown code fences, and core skill requirements cannot drift silently.

## Design Decisions & Guardrails

- **Fix broken Markdown fences:** Remove the dangling triple-backtick fences at the end of `plugin/skills/vibeguard-security-review/SKILL.md`.
- **Align `vibeguard-git-flow` with VibeGuard's non-blocking local-first design:** Clarify that branch/pull steps apply when remote `origin` is configured (skipping `git pull origin` in local-only repos), document optional scopes (`type(scope): description`) and Lefthook `commit-msg` validation, and include `git fetch --prune` in post-merge cleanup.
- **Align `vibeguard-security-review` report template with its rules:** Add `### Checked & Passed` to the report output format and specify the return to `vibeguard-git-flow` once `CRITICAL`/`HIGH` findings are resolved.
- **Task-relevant verification:** Since F05 only modifies skill Markdown files and contract tests (no changes to `hookRunner` or `hookHandlers`), verify via `typecheck`, `lint`, `test` (including the new skill contract tests), `build`, and `graph-it` without duplicating F03/F04 `hook-runner.cjs` sandbox runs.

---

## Proposed Changes

### Skills (`plugin/skills/`)

- **[MODIFY]** `plugin/skills/vibeguard-git-flow/SKILL.md` — Clarify local-only vs `origin` behavior, Conventional Commit scopes + Lefthook `commit-msg`, PR creation (`gh`/MCP), and `git fetch --prune` post-merge cleanup.
- **[MODIFY]** `plugin/skills/vibeguard-security-review/SKILL.md` — Remove trailing broken code fences, add `### Checked & Passed` to the Report Output Format, and note the post-review return to `vibeguard-git-flow`.

### Contract Tests & Plan Sync (`src/core/plugin/`, `docs/plan/`)

- **[NEW]** `src/core/plugin/skillsContract.test.ts` — Validate YAML frontmatter (`name` matching folder, non-empty `description`), balanced Markdown fences across all `plugin/skills/*/SKILL.md`, and F05 skill requirements.
- **[MODIFY]** `docs/plan/20261206-plugin-stabilization/plan.md` — Link F05 sub-plan document.

### `[DELETE]` / Cleanup

- Cleanup: None.

#### Execution Checklist

- [x] Create `feat/f05-git-flow-security-review` branch and persist F05 plan
- [x] Update `plugin/skills/vibeguard-git-flow/SKILL.md` and `plugin/skills/vibeguard-security-review/SKILL.md`
- [x] Add `src/core/plugin/skillsContract.test.ts`
- [x] Run `typecheck`, `lint`, `test`, `build`, and `graph-it` dead-code scan
- [x] Link F05 sub-plan in `docs/plan/20261206-plugin-stabilization/plan.md`

---

## Verification Plan

### Automated Tests & Static Checks

- `npm run typecheck`
- `npm run lint`
- `npm test` (including `src/core/plugin/skillsContract.test.ts`)
- `npm run build`
- `graph-it scan && graph-it tool scan_dead_code`
