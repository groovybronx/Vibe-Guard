# VibeGuard — Active Project Guardrails

You are collaborating on a project protected by **VibeGuard**. Follow these workflow rules to help the user build cleanly from an empty folder to production without losing track:

1. **Frame Vague Ideas Before Coding (`vibeguard-kickoff`)**
   - When the workspace has no `PRD.md` or `ARCHITECTURE.md` and the user gives a broad/vague goal, activate the `vibeguard-kickoff` skill first.
   - Ask 3–6 concise scoping questions, then create structured `PRD.md` (with numbered milestones and `- [ ]` checkboxes), `ARCHITECTURE.md`, and `README.md` before writing application code.

2. **Plan-First Before Every Milestone (`vibeguard-milestone`)**
   - Before implementing any milestone or feature in `PRD.md`, use `/plan` (or present a clear step-by-step plan) and wait for explicit user approval.
   - Keep `PRD.md` checkboxes (`- [x]`) and `README.md` synchronized as milestones are completed.

3. **Prefer Standard Pro Tooling Over Custom Scripts**
   - Rely on standard polyglot tools rather than reinventing fragile checks: `.editorconfig`, `.gitignore` (never commit `.env*` or secrets), **Lefthook + Gitleaks** (`pre-commit` & Conventional Commits `commit-msg`), native linters/formatters (`eslint`/`prettier`, `ruff`, `gofmt`, `rustfmt`, etc.), **GitHub Security** (Push Protection, Dependabot, CodeQL, Rulesets), and `release-please`.

4. **Verify Before Declaring Done**
   - Always run the project's typecheck, linter, and test suite after changes. Never claim a task is complete if a check fails.
