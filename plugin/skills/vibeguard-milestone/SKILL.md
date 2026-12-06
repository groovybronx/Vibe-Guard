---
name: vibeguard-milestone
description: >-
  Use when implementing a feature, milestone, refactor, or fix. Enforces reading
  PRD.md and ARCHITECTURE.md, creating/updating docs/plan/<YYYYMMDD>-<slug>/plan.md
  during /plan, working on a dedicated branch, running verification checks, and
  keeping docs and AGENTS.md synchronized.
---

# VibeGuard Milestone — Plan-First Execution

Keep every implementation step scoped, reversible, and aligned with `PRD.md` and `ARCHITECTURE.md`.

## Steps

1. **Read context**: Inspect `PRD.md` (product scope & requirements `REQ-*`), `ARCHITECTURE.md` (module boundaries & data flows), `AGENTS.md` (project rules), and any active plan under `docs/plan/*/plan.md`. If `PRD.md` or `ARCHITECTURE.md` is missing or still a skeleton, run `vibeguard-kickoff` first before planning a milestone.
2. **Branch before coding**: If a remote `origin` exists and you are on `main`/`master`, create a dedicated branch (`feat/...`, `fix/...`, `refactor/...`) following `vibeguard-git-flow`.
3. **Plan before editing**: Use `/plan` and persist the approved plan in `docs/plan/<YYYYMMDD>-<slug>/plan.md` with `- [ ]` execution checkboxes. Wait for explicit user approval before modifying application code.
   - Reserve `PRD.md` for product framing and requirements — do **not** pollute `PRD.md` with bugfix or refactor task lists.
   - When refactoring, replacing, migrating, or removing a feature/surface/module, include an explicit `[DELETE]` / `Cleanup` section listing files, exports, dependencies, or docs to remove (or explicitly `Cleanup: None` if purely additive).
4. **Implement cleanly**: Follow the approved plan, keeping changes focused on the current milestone and avoiding unrelated refactors.
   - Keep modules cohesive (split files growing past ~500 LOC instead of accumulating monoliths) and remove dead code or unused exports rather than leaving legacy code behind.
5. **Verify**: Run the stack's deterministic checks (typecheck, linter, unit tests, build). On refactors or cleanups, also run dead-code/unused-export checks (e.g., `graph-it tool scan_dead_code` or the stack's unused-export check). For auth, API, database, or payment changes, run `vibeguard-security-review` before opening a PR.
6. **Sync documentation**:
   - Mark completed tasks as `- [x]` in the active `docs/plan/<YYYYMMDD>-<slug>/plan.md` (or `PRD.md` for legacy projects without `docs/plan/`).
   - Update `ARCHITECTURE.md`, `README.md`, and `AGENTS.md` if new modules, commands, environment variables, or project rules were introduced.
   - Use Conventional Commits (`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`) when committing.
