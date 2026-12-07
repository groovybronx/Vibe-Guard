# PRD — VibeGuard

**Type:** Native **Antigravity Plugin** (`plugin/` — IDE, Antigravity 2.0, & `agy` CLI)
**Target Users:** Solo builders, vibecoders, and product/design creators using AI coding agents who want production-grade engineering workflows from an empty folder to release.

---

## 1. Problem & Value Proposition

When an AI-assisted project starts in an empty folder from a broad idea, four failure modes commonly derail delivery:

1. **Unframed Coding:** A vague prompt pushes the agent to generate code before `PRD.md`, `ARCHITECTURE.md`, and a `/plan` exist.
2. **Missing Pro Tooling:** No stack-aware `.gitignore`, `.editorconfig`, native linter/formatter, Git hooks (`pre-commit`, `commit-msg`), CI workflow, or GitHub security protections.
3. **Documentation & Context Drift:** `PRD.md`, `docs/plan/*/plan.md`, `ARCHITECTURE.md`, `README.md`, and `AGENTS.md` fall out of sync as features ship.
4. **Secret Leaks & Destructive Changes:** Hardcoded API keys, client-exposed env vars, runaway `useEffect` billing loops, or large unbacked AI edits with no clean rollback path.

**Value Proposition:**
VibeGuard acts as an **active project conductor** inside Antigravity. It orchestrates proven industry tools (**GitHub Security APIs**, **Lefthook**, **Gitleaks**, native stack linters/formatters, **`release-please`**) and native Antigravity primitives (**Lifecycle Hooks**, **Skills**, `/plan`, **MCP App Cockpit**) — backed by an isolated Git safety net.

---

## 2. Core Principles

1. **Orchestrate, Don't Reinvent:** Delegate deterministic checks to standard polyglot tools and native GitHub/Antigravity APIs rather than fragile custom scripts.
2. **Polyglot by Design:** Pair a language-agnostic core (`src/core/`) with an extensible `StackProfile` registry.
3. **Plan-First & Non-Blocking:** Require `/plan` approval before milestones while keeping lifecycle reminders educational and non-blocking.
4. **Freedom with Real Guardrails:** Allow public or private GitHub repositories freely; configure native GitHub security protections via API and compensate locally with Lefthook + Gitleaks.

---

## 3. Core Requirements (`REQ-*`)

- **REQ-01 — Progressive Framing & Planning (`vibeguard-kickoff`, `vibeguard-milestone`, `docHealth`):**
  - Guide empty folders (`empty-folder` / `needs-kickoff`) into canonical `PRD.md`, `docs/plan/<YYYYMMDD>-<slug>/plan.md`, `ARCHITECTURE.md`, `README.md`, and `AGENTS.md`.
  - Track milestone progress (`[x]` / `[ ]`), detect skeleton or structurally incomplete docs, and warn on broken path references or oversized files (`> 500` LOC).
- **REQ-02 — Polyglot Workspace & GitHub Security Setup (`StackProfile`, `setupGuard`, `githubSecurity`):**
  - Detect project stacks (`Node.js / TypeScript`, `Python`, `Go`, `Rust`, `PHP`, `Dart / Flutter`, `.NET`, `Java / Kotlin`, Generic) and generate `.gitignore` (preserving `.env*`), `.editorconfig`, `.vscode/settings.json` / `extensions.json`, `launch.json`, CI workflows, and `release-please` configs.
  - Configure **Lefthook** + **Gitleaks** (`pre-commit`, `commit-msg` Conventional Commits) with graceful binary-missing degradation.
  - Configure GitHub **Secret Scanning + Push Protection**, **Dependabot**, **CodeQL Default Setup**, and **Repository Rulesets** via REST API.
- **REQ-03 — Isolated Git Safety Net (`gitClient`, `blastRadius`, `snapshotManager`):**
  - Store manual, automatic, and pre-rollback snapshots exclusively under `refs/vibeguard/snapshots/*` without polluting `main`/`HEAD`.
  - Compute real-time Blast Radius (`safe`, `warning`, `critical`) and require confirmation + `pre-rollback-backup` before restoring.
- **REQ-04 — Focused Vibecoding Radar & `AGENTS.md` Sync (`radar`, `agentsSync`):**
  - Catch real-time vibecoding traps not covered by standard linters (`clientEnvExposure` for `NEXT_PUBLIC_*`/`VITE_*` and `costLoops` for runaway `useEffect` calls).
  - Non-destructively merge learned project rules inside `<!-- VIBEGUARD:START/END -->` markers in `AGENTS.md`.
- **REQ-05 — Native Antigravity Plugin & MCP App Cockpit (`plugin/`, `src/plugin/`):**
  - Provide `SessionStart`, `PreToolUse`, and `Stop` hooks (`plugin/hooks.json`, `plugin/dist/hook-runner.cjs`).
  - Expose `vibeguard_cockpit` (`aux_pane` & `global`) and app-only `vibeguard_app_refresh` / `vibeguard_app_action` over stdio MCP (`plugin/mcp_config.json`, `plugin/dist/mcp-server.cjs`, `plugin/dist/cockpit-app.html`).

---

## 4. Target Architecture

```text
plugin/       # Distributable Antigravity Plugin (plugin.json, hooks.json, mcp_config.json, rules/, skills/, dist/)
src/
├── core/     # 100% pure TypeScript business logic (stacks, docs, hygiene, git, github, setup, radar, agents, release, cockpit, plugin)
└── plugin/   # Antigravity Plugin runtime (hookRunner.ts, stdio mcpServer.ts, MCP App Cockpit)
```

> Historical milestone delivery logs are maintained in [CHANGELOG.md](./CHANGELOG.md) and [docs/plan/20261206-plugin-stabilization/plan.md](./docs/plan/20261206-plugin-stabilization/plan.md).
