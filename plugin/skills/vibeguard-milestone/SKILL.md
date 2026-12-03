---
name: vibeguard-milestone
description: >-
  Use when implementing a feature or milestone from PRD.md. Enforces reading
  PRD.md and ARCHITECTURE.md, drafting and approving a /plan before editing
  code, running verification checks, and updating PRD.md checkboxes.
---

# VibeGuard Milestone — Plan-First Execution

Keep every implementation step scoped, reversible, and aligned with `PRD.md`.

## Steps

1. **Read context**: Inspect `PRD.md` (find the next `- [ ]` milestone) and `ARCHITECTURE.md` to confirm module boundaries and conventions.
2. **Plan before editing**: Use `/plan` (or present a concise file-by-file plan with verification commands) and wait for explicit user approval before modifying application code.
3. **Implement cleanly**: Follow the approved plan, keeping changes focused on the current milestone and avoiding unrelated refactors.
4. **Verify**: Run the stack's deterministic checks (typecheck, linter, unit tests, build). Fix any failures before proceeding.
5. **Sync documentation**:
   - Mark completed tasks as `- [x]` in `PRD.md`.
   - Update `README.md` (or `ARCHITECTURE.md`) if new commands, environment variables, or modules were added.
   - Use Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`) when committing.
