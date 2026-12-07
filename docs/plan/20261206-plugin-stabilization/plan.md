# Plan — Plugin Stabilization, Slim-Down & 1-by-1 Feature Validation (2026-12-06)

**Type:** `refactor` / `fix` / `docs`

## Goal

Eliminate duplicate legacy surfaces (`src/ide/` and `src/web/`), fix all P0 security/performance/reliability findings from the 2026-12-06 audit, and systematically verify, document, and sign off every plugin feature 1-by-1 so the codebase stays lean, predictable, and drift-free.

---

## 1. Locked Decisions

1. **Single Surface:** Antigravity Plugin only (`src/core/` + `src/plugin/` + `plugin/`); `src/ide/` and `src/web/` are decommissioned.
2. **Language:** English-only across `src/core/`, `src/plugin/`, and Cockpit UI (Antigravity agents communicate in the user's language automatically).
3. **MCP Cold-Start (Option A):** Model-callable `vibeguard_cockpit` stays strictly confined to `trustedRoots`; human-triggered app-only `vibeguard_app_refresh` allows selecting an existing project directory strictly under `os.homedir()` (excluding `~` itself, `pluginRoot`, and sensitive hidden directories such as `.ssh`, `.aws`, `.gnupg`, `.config`, `.kube`, `.gemini`, `.npm`, `.git`).
4. **Local `README.md` Diff:** Kept and folded cleanly into Chantier A.
5. **Planning Strategy (Anti-Drift):** Chantier A and Chantier B have full technical execution plans now; Chantier C (`F01`–`F12`) sub-plans are written just-in-time on the clean post-B codebase (1 PR = 1 fresh session) so no plan references obsolete paths or symbols.
6. **Local Plugin Hygiene:** Disable the globally installed VibeGuard plugin while working inside `Vibe-Guard`; test the built plugin (`plugin/`) only in dedicated sandbox repositories.

---

## 2. Execution Order & Sub-Plans

- [x] **Phase 0 — Development Hygiene:** Disable the globally installed VibeGuard plugin while developing inside `Vibe-Guard`, and execute each phase on a dedicated branch (`1 PR` per phase).
- [x] **Chantier A — Plugin-Only Slim-Down & EN-Only Simplification** → [chantier-a-slim-down.md](./chantier-a-slim-down.md) (branch `refactor/remove-ide-web`)
- [x] **Chantier B — P0 Security, Performance, Version & Contract Hardening** → [chantier-b-p0-hardening.md](./chantier-b-p0-hardening.md) (branch `fix/audit-p0-hardening`)
- [x] **Chantier C — 1-by-1 Feature Validation (`F01`–`F12`)** → Just-in-time mini-plan per feature on the clean post-B codebase.

---

## 3. Chantier C — 1-by-1 Feature Validation Matrix (`F01`–`F12`)

### Mandatory Acceptance Gates (Required before marking any feature `[x]`)

1. **Automated & Sandbox Verification:** Unit tests pass (`npm test`), and the built plugin (`plugin/`) is verified end-to-end in a clean sandbox repository.
2. **Single-Source & Anti-Bloat Hygiene:** No duplicate constants/lists, no orphaned exports (`graph-it tool scan_dead_code`), and strict typing (`0 any`).
3. **Accurate Concise Documentation:** Relevant skill/rule/doc matches actual implemented behavior without volatile implementation bloat.
4. **Explicit User Sign-Off:** Reviewed and approved by the user before moving to the next feature.

### Feature Checklist

- [x] **F01 — Canonical Doc Schemas & Structural Health Engine** (`src/core/docs/docSchemas.ts`, `src/core/docs/docHealth.ts`, `plugin/skills/vibeguard-kickoff/SKILL.md` → [f01-canonical-doc-schemas.md](./f01-canonical-doc-schemas.md)): Enforce strict per-file roles (`PRD.md`, `docs/plan/*/plan.md`, `ARCHITECTURE.md`, `README.md`, `AGENTS.md`), add real structural checks (missing key sections, broken path refs, backlog pollution in `PRD.md`), and fix broken Markdown code fences in `vibeguard-kickoff/SKILL.md`.
- [x] **F02 — Anti-Bloat & Code Hygiene Guardrails** (`src/core/hygiene/codeHygiene.ts`, `src/core/docs/docSchemas.ts`, `src/core/docs/docHealth.ts`, `src/core/plugin/hookHandlers.ts`, `plugin/skills/vibeguard-milestone/SKILL.md` → [f02-anti-bloat-code-hygiene.md](./f02-anti-bloat-code-hygiene.md)): Add mandatory `[DELETE] / Cleanup` section in milestone plans when replacing features/surfaces, and add deterministic structural health signals (e.g., oversized file warnings > 500 LOC, dead-code/boundary reminders).
- [x] **F03 — Lifecycle Hooks (`SessionStart`, `PreToolUse`, `Stop`)** (`plugin/hooks.json`, `src/plugin/hookRunner.ts`, `src/core/plugin/hookHandlers.ts` → [f03-lifecycle-hooks.md](./f03-lifecycle-hooks.md)): Accurate phase/progress injection, calibrated cooldowns (avoid noisy repeated `PRD.md` prompts), destructive command guards, and loop-free Stop check.
- [x] **F04 — Kickoff & Milestone Workflows** (`plugin/rules/AGENTS.md`, `plugin/skills/vibeguard-kickoff/SKILL.md`, `plugin/skills/vibeguard-milestone/SKILL.md` → [f04-kickoff-milestone-workflows.md](./f04-kickoff-milestone-workflows.md)): End-to-end flow from empty folder to framed docs to `/plan` execution.
- [x] **F05 — Git Flow & Pre-PR Security Review Skills** (`plugin/skills/vibeguard-git-flow/SKILL.md`, `plugin/skills/vibeguard-security-review/SKILL.md` → [f05-git-flow-security-review.md](./f05-git-flow-security-review.md)): Branching conventions, Conventional Commits, Squash & Merge, and BaaS/API security checklist.
- [x] **F06 — Git Safety Net: Blast Radius, Isolated Snapshots & Rollback** (`src/core/git/gitClient.ts`, `blastRadius.ts`, `snapshotManager.ts` → [f06-git-safety-net.md](./f06-git-safety-net.md)): Isolated `refs/vibeguard/snapshots/*`, auto-snapshot + pruning, and safe rollback with `pre-rollback-backup`.
- [x] **F07 — Polyglot Stack Detection & Workspace Quality Baseline** (`src/core/stacks/stackRegistry.ts`, `gitignoreGenerator.ts`, `envGuard.ts`, `workspaceQuality.ts`, `debugConfig.ts` → [f07-polyglot-workspace-baseline.md](./f07-polyglot-workspace-baseline.md)): Stack profiles, GitHub `.gitignore` API + `.env*` protection, `.editorconfig`, `.vscode/settings.json` & `extensions.json`, and `launch.json`.
- [x] **F08 — Local Git Hooks Guard (Lefthook + Gitleaks + Conventional Commits)** (`src/core/setup/hooksGuard.ts` → [f08-local-git-hooks-guard.md](./f08-local-git-hooks-guard.md)): Safe `{staged_files}` quoting, graceful degradation when binaries are absent, and OS install hints.
- [x] **F09 — GitHub Security, Polyglot CI & Release Guard** (`src/core/github/githubSecurity.ts`, `src/core/setup/githubWorkflow.ts`, `src/core/release/releaseGuard.ts` → [f09-github-security-ci-release.md](./f09-github-security-ci-release.md)): Secret Scanning + Push Protection, Dependabot alerts/updates + `.github/dependabot.yml`, CodeQL Default Setup, default branch Ruleset, CI workflow, and `release-please` + `CHANGELOG.md`.
- [x] **F10 — Real-Time Vibecoding Radar & Polyglot `AGENTS.md` Sync** (`src/core/radar/`, `src/core/agents/` → [f10-radar-and-agents-sync.md](./f10-radar-and-agents-sync.md)): `clientEnvExposure`, `costLoops`, bounded scanning, and non-destructive `AGENTS.md` sync.
- [x] **F11 — MCP Server & Unified Cockpit MCP App** (`plugin/mcp_config.json`, `src/plugin/mcp/mcpServer.ts`, `src/plugin/mcp/workspaceResolution.ts`, `src/plugin/mcp/app/cockpitApp.ts`, `src/plugin/mcp/app/cockpitRenderer.ts`, `src/core/cockpit/`, `src/core/setup/setupGuard.ts` → [f11-mcp-cockpit-app.md](./f11-mcp-cockpit-app.md)): Clean first-launch workspace resolution, Setup Guard accordions, 1-click actions, EN-only consistency, and CSP-safe bundle.
- [x] **F12 — Self-Alignment, CI/CD, Sandbox Field Test & Rebranding Readiness** (`.github/workflows/`, `PRD.md`, `ARCHITECTURE.md`, `README.md`, `AGENTS.md`, `docs/plan/20261205-onevibe-rebranding/plan.md` → [f12-self-alignment.md](./f12-self-alignment.md)): Migrate VibeGuard's own docs to its canonical schemas, clean merged branches & triage Dependabot PRs, run full field test in a fresh sandbox repo, then proceed cleanly to OneVibe rebranding.
