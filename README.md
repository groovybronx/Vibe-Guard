<div align="center">

<img src="plugin/assets/logo.svg" alt="VibeGuard" width="84" height="84" />

# VibeGuard

**Start from a vague idea. Ship with pro guardrails.**

An **Antigravity native plugin** (IDE, 2.0, & `agy` CLI) that guides AI-assisted projects from an empty folder to production — with `PRD.md` framing, plan-first milestones, polyglot pro tooling, and an isolated Git safety net.

![Version](https://img.shields.io/badge/version-0.21.0?style=flat-square) <!-- x-release-please-version -->
![Platform](https://img.shields.io/badge/platform-Antigravity_Plugin-8250df?style=flat-square)
![Polyglot](https://img.shields.io/badge/stacks-polyglot-8250df?style=flat-square)

[Quick Start](#quick-start) · [Why VibeGuard](#why-vibeguard) · [The 5-Step Workflow](#the-5-step-workflow) · [What's Inside](#whats-inside) · [Development](#development) · [Privacy](#privacy-and-performance)

</div>

---

## Why VibeGuard

AI coding agents can generate an entire app in seconds — but without structure, a single vague prompt can skip planning, leave secrets exposed, or overwrite working code with no clean way back.

VibeGuard acts as your **active project conductor** inside Antigravity. Instead of reinventing fragile custom scripts, it orchestrates **proven industry tools** (**GitHub Security APIs**, **Lefthook**, **Gitleaks**, native stack linters, **`release-please`**) and **native Antigravity primitives** (Lifecycle Hooks, Skills, `/plan`, MCP App Cockpit) — backed by an invisible Git safety net.

| Without guardrails                                          | With VibeGuard                                                                                                                 |
| :---------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------- |
| Jumping straight into code from a vague prompt              | **Kickoff & Plan-First** (`vibeguard-kickoff`, `vibeguard-milestone`) frames `PRD.md`, `ARCHITECTURE.md`, and `/plan` first    |
| Missing `.gitignore`, `.editorconfig`, or pre-commit checks | **Polyglot Setup Guard** configures stack-aware tooling, **Lefthook**, and **Gitleaks** in 1 click                             |
| An agent overwrites 15 files with no backup                 | **Isolated Git Snapshots** (`refs/vibeguard/snapshots/*`) & **1-Click Rollback** without polluting `main`                      |
| Hardcoded API keys or client-exposed env vars               | **Gitleaks** (`pre-commit`) + **GitHub Secret Scanning & Push Protection** + **Client Env Radar** (`NEXT_PUBLIC_*` / `VITE_*`) |
| A broken `useEffect` triggers an infinite API billing loop  | **Cost Loop Radar** flags runaway `useEffect` fetch and AI SDK calls before you ship                                           |
| `PRD.md`, `README.md`, and `AGENTS.md` drifting out of sync | **Doc Health Compass**, **`Stop` Hook** reminders, and automatic **`AGENTS.md` Rule Sync**                                     |

---

## Quick Start

VibeGuard is distributed as a self-contained **Antigravity Plugin** (`plugin/`) compatible with **Antigravity IDE**, **Antigravity 2.0**, and **`agy` CLI**.

### Option 1: Install from GitHub Releases (Recommended)

1. Download and extract `vibeguard-plugin-*.zip` from the [**Releases**](https://github.com/groovybronx/Vibe-Guard/releases) page.
2. Point Antigravity (IDE, 2.0, or `agy` CLI) to the extracted `plugin/` directory (containing `plugin.json`, `hooks.json`, `mcp_config.json`, `rules/`, `skills/`, and `dist/`).

### Option 2: Build from Source

```bash
git clone https://github.com/groovybronx/Vibe-Guard.git
cd Vibe-Guard
npm ci
npm run build
```

Then load the local `./plugin` directory in Antigravity.

### First Prompts to Try

Once the plugin is loaded, try any of its built-in prompts:

- `"Open the VibeGuard Cockpit for this project"`
- `"Frame this project idea with vibeguard-kickoff before coding"`
- `"Plan the next PRD.md milestone with /plan"`

---

## The 5-Step Workflow

VibeGuard adapts to your project's current state using a **zero-noise** principle: setup actions only appear when something is missing and disappear once configured.

1. **Step 0 — Empty Folder**: Initializes `git init -b main`, `.editorconfig`, a starter `.gitignore`, and `AGENTS.md`.
2. **Step 1 — Vague Idea → Framing**: Guides you through `vibeguard-kickoff` to produce `PRD.md` (with `[ ]` milestones), `ARCHITECTURE.md`, `README.md`, and `AGENTS.md` before writing application code.
3. **Step 2 — Stack Detected → Pro Essentials**: Generates a stack-aware `.gitignore` via GitHub's official templates API (always protecting `.env*`), editor quality defaults, **Lefthook** (`gitleaks protect --staged`, staged lint/format, Conventional Commits `commit-msg`), debug config, GitHub Actions CI, and `release-please`.
4. **Step 3 — Iterative Build (Plan-First)**: Encourages `/plan` before each milestone via `vibeguard-milestone`, backed by isolated Auto-Snapshots, Blast Radius monitoring, focused Radar scans, and end-of-turn `Stop` checks.
5. **Step 4 — Secure GitHub Release**: Configures Public or Private GitHub repositories via REST API with **Secret Scanning + Push Protection**, **Dependabot Alerts & Security Updates** (+ `.github/dependabot.yml`), **CodeQL Default Setup**, and **Repository Rulesets**, paired with `vibeguard-security-review`.

---

## What's Inside

### 1. MCP App Cockpit (`vibeguard_cockpit`)

Served over stdio by `plugin/mcp_config.json` (`plugin/dist/mcp-server.cjs`) and rendered as a self-contained MCP App (`plugin/dist/cockpit-app.html`) in Antigravity's `aux_pane` or `global` view:

- **Project Compass**: Live phase (`empty-folder`, `needs-kickoff`, `needs-setup`, `in-progress`, `ready-for-release`), detected stack(s), and `PRD.md` / `docs/plan/` progress.
- **Git Safety Net**: Real-time **Blast Radius** status, isolated snapshots, and 1-click rollback.
- **1-Click Setup Guard**: Run `initGit`, `protectEnv`, `applyQuality`, `setupLefthook`, `setupCi`, `setupRelease`, `setupDebug`, `syncAgents`, `githubSecurity`, and `scanRadar` directly from the Cockpit.

### 2. Lifecycle Hooks (`plugin/hooks.json`)

Executed by `plugin/dist/hook-runner.cjs`:

- **`SessionStart`**: Injects workspace phase (including `needs-setup` missing baseline), detected stack(s), doc/skeleton status, code hygiene warnings, and `PRD.md` / active `plan.md` progress into the agent's context.
- **`PreToolUse`**: 1h cooldown-calibrated `PRD.md` reminder and `main` branch reminder before writing application code, `force_ask` guard for destructive commands (`git push --force`, `git reset --hard`, `git clean -f`, `git checkout -- .`, `git restore .`, `rm -rf .git`/`/`/`~`), and automatic isolated Git snapshots before edit waves.
- **`Stop`**: Loop-free end-of-turn check (`continuationActive`, `executionNum`, `error`) running Radar + oversized-file hygiene on modified files and reminding to verify checks and keep `docs/plan/` / `PRD.md`, `README.md`, and `AGENTS.md` in sync.

### 3. Skills & Rules (`plugin/skills/`, `plugin/rules/AGENTS.md`)

- **`vibeguard-kickoff`**: Turn a vague idea into `PRD.md`, `ARCHITECTURE.md`, `README.md`, and `AGENTS.md`.
- **`vibeguard-milestone`**: Plan-first execution for features, refactors, and fixes.
- **`vibeguard-git-flow`**: Clean branching, Conventional Commits, Squash & Merge, and safe local resynchronization.
- **`vibeguard-security-review`**: Structured pre-PR / pre-production security audit.

### 4. Polyglot Setup, Git Safety Net & Focused Radar

- **Extensible Stack Registry (`StackProfile`)**: Auto-detects **Node.js / TypeScript**, **Python**, **Go**, **Rust**, **PHP**, **Dart / Flutter**, **.NET**, **Java / Kotlin**, and generic workspaces.
- **Graceful External Tooling**: Configures **Lefthook** + **Gitleaks** and native linters/formatters while detecting missing binaries so `git commit` never breaks.
- **Isolated Snapshots**: Stores manual and automatic snapshots under `refs/vibeguard/snapshots/*` (zero commit spam on `main`), prunes old `auto` snapshots while preserving `manual` and `pre-rollback-backup` refs, and confirms impacted files before restoring.
- **Focused VibeCoding Radar**: Complements Gitleaks, native linters, and CodeQL by catching real-time vibecoding traps:
  - `clientEnvExposure`: Secret-like environment variables exposed to client bundles (`NEXT_PUBLIC_*`, `VITE_*`).
  - `costLoops`: Runaway `useEffect` fetch or AI SDK calls missing proper dependency arrays.
- **`AGENTS.md` Rule Sync**: Safely merges learned rules into `AGENTS.md` inside `<!-- VIBEGUARD:START/END -->` markers without overwriting manual instructions.

---

## Development

### Repository Layout

```text
plugin/       # Distributable Antigravity Plugin (plugin.json, hooks.json, mcp_config.json, rules/, skills/, dist/)
src/
├── core/     # 100% pure TypeScript business logic (stacks, git, github, setup, radar, docs, cockpit, plugin)
└── plugin/   # Antigravity Plugin runtime (hookRunner.ts, stdio mcpServer.ts, MCP App frontend)
```

### Verification

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

- `npm run build` compiles `plugin/dist/hook-runner.cjs`, `plugin/dist/mcp-server.cjs`, and `plugin/dist/cockpit-app.html` (via `scripts/build-mcp-app.mjs`).

---

## Privacy and Performance

- **Local Static Analysis**: Git checks, Radar scans, and `PRD.md` health evaluations run locally on your machine.
- **No Telemetry**: VibeGuard collects no telemetry. Network calls are limited to explicit, user-triggered GitHub API actions (`.gitignore` templates, repository creation, and security/workflow setup).
- **Low Overhead**: Asynchronous, debounced scans with automatic exclusions (`node_modules`, `.git`, `dist`, `.next`, `build`, `coverage`, etc.).
