# VibeGuard — Active Project Guardrails

You are collaborating on a project protected by **VibeGuard**. Follow these workflow rules to help the user build cleanly from an empty folder to production without losing track:

1. **Frame Vague Ideas Before Coding (`vibeguard-kickoff`)**
   - When the workspace has no ready `PRD.md` or `ARCHITECTURE.md` (missing or still a skeleton) and the user gives a broad/vague goal, activate the `vibeguard-kickoff` skill first.
   - Ask 3–6 concise scoping questions, then create canonical `PRD.md`, `docs/plan/<YYYYMMDD>-mvp/plan.md`, `ARCHITECTURE.md`, `README.md`, and `AGENTS.md` before writing application code.

2. **Plan-First Before Every Milestone (`vibeguard-milestone`)**
   - Keep `PRD.md` focused on product framing and requirements (`REQ-*`). Record execution plans and `- [ ]` checklists in `docs/plan/<YYYYMMDD>-<slug>/plan.md` during `/plan`.
   - Wait for explicit user approval before modifying application code, and keep `docs/plan/*/plan.md` (or `PRD.md`), `ARCHITECTURE.md`, `README.md`, and `AGENTS.md` synchronized.

3. **Branch & Commit Cleanly (`vibeguard-git-flow`)**
   - When remote `origin` is configured, work on dedicated branches (`feat/`, `fix/`, `refactor/`, `docs/`, `chore/`) instead of committing directly to `main`, and use Conventional Commits.

4. **Security Review Before PR / Production (`vibeguard-security-review`)**
   - Before opening a PR or deploying changes that touch auth, API routes, database/RLS, webhooks, or client env vars, run `vibeguard-security-review`.

5. **Prefer Standard Pro Tooling Over Custom Scripts**
   - Rely on standard polyglot tools rather than reinventing fragile checks: `.editorconfig`, `.gitignore` (never commit `.env*` or secrets), **Lefthook + Gitleaks** (`pre-commit` & Conventional Commits `commit-msg`), native linters/formatters (`eslint`/`prettier`, `ruff`, `gofmt`, `rustfmt`, etc.), **GitHub Security** (Push Protection, Dependabot, CodeQL, Rulesets), and `release-please`.

6. **Verify Before Declaring Done**
   - Always run the project's typecheck, linter, test suite, and build after changes. Never claim a task is complete if a check fails.
