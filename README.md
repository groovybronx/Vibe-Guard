<div align="center">

<img src="assets/icon.png" alt="VibeGuard" width="84" height="84" />

# VibeGuard

**The active project guardrail, polyglot setup orchestrator, and workflow cockpit for AI-assisted coding.**

Guide AI agents in **Antigravity** (IDE, 2.0, & `agy` CLI) and **VS Code** from an empty folder to production — with `PRD.md` framing, plan-first milestones, industry-standard security tooling, and an isolated Git safety net.

![Version](https://img.shields.io/badge/version-0.14.0-8250df?style=flat-square) <!-- x-release-please-version -->
![Polyglot](https://img.shields.io/badge/stacks-polyglot-8250df?style=flat-square)
![Localization](https://img.shields.io/badge/i18n-EN_%7C_FR-8250df?style=flat-square)
![Architecture](https://img.shields.io/badge/surface-Plugin_%2B_VSIX-8250df?style=flat-square)

[Why VibeGuard](#why-vibeguard) · [Architecture (v2)](#architecture-v2) · [Workflow (Steps 0–4)](#workflow-steps-04) · [Features](#features) · [Installation](#installation) · [Configuration](#configuration) · [Privacy](#privacy-and-performance)

</div>

---

## Why VibeGuard

AI coding agents can generate code in seconds, but without framing and guardrails a single vague prompt can skip planning, leave a repository unconfigured, or overwrite working code with no clean recovery path.

VibeGuard acts as an **active project conductor**: instead of reinventing fragile custom scripts, it orchestrates **proven industry tools** (**GitHub Security APIs**, **Lefthook**, **Gitleaks**, native linters/formatters, **`release-please`**) and **native Antigravity primitives** (Hooks, Skills, `/plan`, MCP App) — backed by an invisible Git safety net.

| Problem                                                     | How VibeGuard solves it                                                                                                        |
| :---------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------- |
| Starting from a vague idea with no structure                | **PRD Compass & Kickoff** (`vibeguard-kickoff` / `vibeguard-milestone`) frames `PRD.md`, `ARCHITECTURE.md`, and `/plan`        |
| Missing `.gitignore`, `.editorconfig`, or secret hooks      | **Polyglot Setup Guard** configures stack-aware tooling, **Lefthook**, and **Gitleaks** in 1 click                             |
| An agent overwrites 15 files with no clean backup           | **Isolated Git Snapshots** (`refs/vibeguard/snapshots/*`) & **1-Click Rollback** without polluting `main`                      |
| Hardcoded API keys or client-exposed environment variables  | **Gitleaks** (`pre-commit`) + **GitHub Secret Scanning & Push Protection** + **Client Env Radar** (`NEXT_PUBLIC_*` / `VITE_*`) |
| A broken `useEffect` triggers an infinite API billing loop  | **Cost Loop Radar** flags runaway `useEffect` fetch and AI SDK calls locally on save                                           |
| `PRD.md`, `README.md`, and `AGENTS.md` drifting out of sync | **Doc Health Compass**, **`Stop` Hook** reminders, and automatic **`AGENTS.md` Rule Sync**                                     |

---

## Architecture (v2)

VibeGuard v2 combines two complementary surfaces powered by a shared, pure-TypeScript core (`src/core/`, zero `vscode` imports):

1. **Antigravity Native Plugin (`plugin/`)**:
   - **MCP App Cockpit (`vibeguard_cockpit`)**: Interactive `aux_pane` / `global` dashboard displaying project phase (`empty-folder`, `needs-kickoff`, `needs-setup`, `in-progress`, `ready-for-release`), detected stack(s), `PRD.md` progress, Git Safety Net (Snapshot / Rollback), and 1-click Setup Guard actions.
   - **Lifecycle Hooks (`plugin/hooks.json`)**:
     - `SessionStart`: Injects workspace phase, detected stack, and `PRD.md` / active `plan.md` progress into the session context.
     - `PreToolUse`: Non-blocking `PRD.md` / `plan.md` reminder before writing application code, `main` branch protection when `origin` is configured, `git push --force` protection on `main`, and automatic Git snapshots before edit waves.
     - `Stop`: End-of-turn check running Radar on modified files and reminding to run tests/lint and keep `PRD.md` / `plan.md`, `README.md`, and `AGENTS.md` synchronized.
   - **Skills & Rules (`plugin/skills/`, `plugin/rules/AGENTS.md`)**: Progressive `vibeguard-kickoff`, `vibeguard-milestone`, `vibeguard-git-flow`, and `vibeguard-security-review` skills.

2. **IDE Extension (`.vsix` for Antigravity & VS Code)**:
   - Real-time **Radar** inline diagnostics (`clientEnvExposure` and `costLoops`).
   - Status bar **Blast Radius** gauge (`normal`, `warning`, `critical`) tracking modified files, deleted lines, and sensitive paths.
   - Sidebar **Setup Guard** (accordion cards) and **Radar** views, F5 `launch.json` generation, and `AGENTS.md` rule sync.

3. **Web Cockpit Preview Server (`src/web/`)**:
   - Local HTTP preview server (`npm run dev` / `npm start`, bundled as `dist/web-server.cjs`) exposing the unified Cockpit UI and Radar scan API in a browser.

---

## Workflow (Steps 0–4)

VibeGuard guides projects progressively from an empty folder to production:

- **Step 0 — Empty Folder**: Initializes `git init -b main`, `.editorconfig`, a base `.gitignore`, and a starter `AGENTS.md`.
- **Step 1 — Vague Idea → Framing**: Runs `vibeguard-kickoff` to produce `PRD.md` (with `[ ]` milestones), `ARCHITECTURE.md`, and `README.md` before writing application code.
- **Step 2 — Stack Detected → Pro Essentials**: Generates a stack-aware `.gitignore` via GitHub's official templates API (guaranteeing `.env*` protection), `.vscode/settings.json` (`formatOnSave`), `.vscode/extensions.json`, **Lefthook** (`gitleaks protect --staged`, staged lint/format, Conventional Commits `commit-msg`), F5 `launch.json`, GitHub Actions CI, and `release-please`.
- **Step 3 — Iterative Build (Plan-First)**: Enforces `/plan` before each `PRD.md` milestone via `vibeguard-milestone`, backed by isolated Auto-Snapshots, Blast Radius monitoring, focused Radar diagnostics, and `Stop` hook verification.
- **Step 4 — Secure GitHub Release**: Creates or configures Public or Private GitHub repositories via REST API with **Secret Scanning + Push Protection**, **Dependabot Alerts & Security Updates** (+ `.github/dependabot.yml`), **CodeQL Default Setup**, and **Repository Rulesets**, backed by **Setup Guard** checks and `vibeguard-security-review`.

---

## Features

VibeGuard follows a **zero-noise** principle: setup actions surface only when something is missing and disappear once your project is configured.

### PRD Compass & Agent Workflow

- **Project Phase & Doc Health Engine**: Evaluates `PRD.md` milestones (`[x]` / `[ ]`), `ARCHITECTURE.md`, `README.md`, `AGENTS.md`, Git state, `.editorconfig`, and `lefthook.yml`.
- **Plan-First Guardrails**: Encourages `/plan` before implementing milestones and keeps `PRD.md` checkboxes aligned with actual progress.

### Polyglot Setup Guard

- **Extensible Stack Registry (`StackProfile`)**: Auto-detects **Node.js / TypeScript**, **Python**, **Go**, **Rust**, **PHP**, **Dart / Flutter**, **.NET**, **Java / Kotlin**, and generic workspaces.
- **Workspace Quality & Git Hooks**: Generates `.editorconfig`, `.gitignore`, `.vscode/settings.json`, `.vscode/extensions.json`, and `lefthook.yml` with **Gitleaks** and native linters/formatters — detecting missing binaries and degrading gracefully so `git commit` never breaks.
- **GitHub Security & Release Guard**: Configures GitHub security features via REST API (transparently handling GitHub Free limits on private repos), polyglot CI workflows, and `release-please`.

### Git Safety Net & Focused Radar

- **Isolated Snapshots & 1-Click Rollback**: Stores manual and automatic snapshots under `refs/vibeguard/snapshots/*` (zero commit spam on `main`), prunes old `auto` snapshots while preserving `manual` and `pre-rollback-backup` refs, and confirms impacted files before restoring.
- **Focused VibeCoding Radar**: Complements Gitleaks, native linters, and CodeQL by catching real-time vibecoding traps on save:
  - `clientEnvExposure`: Secret-like environment variables exposed to client bundles (`NEXT_PUBLIC_*`, `VITE_*`).
  - `costLoops`: Runaway `useEffect` fetch or AI SDK calls missing proper dependency arrays.
- **`AGENTS.md` Rule Sync**: Safely merges learned rules into `AGENTS.md` inside `<!-- VIBEGUARD:START/END -->` markers without overwriting manual instructions.

---

## Installation

### Build from Source (Plugin + IDE Extension)

```bash
git clone https://github.com/groovybronx/Vibe-Guard.git
cd Vibe-Guard
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run package
```

- `npm run build` bundles:
  - `dist/extension.js` (IDE extension)
  - `plugin/dist/hook-runner.cjs` (Antigravity lifecycle hooks)
  - `plugin/dist/mcp-server.cjs` and the bundled MCP App Cockpit UI (`scripts/build-mcp-app.mjs`)
  - `dist/web-server.cjs` (local Web Cockpit preview server, runnable via `npm run dev` or `npm start`)
- `npm run package` locally builds the optional `vibeguard-antigravity-*.vsix` IDE extension package (not published on GitHub Releases).

### Antigravity Native Plugin (`plugin/`)

1. Download and extract `vibeguard-plugin-*.zip` from the [**Releases**](../../releases) page (or run `npm run build` from source).
2. Point Antigravity (IDE, 2.0, or `agy` CLI) to the extracted `plugin/` directory (containing `plugin.json`, `hooks.json`, `mcp_config.json`, `rules/`, `skills/`, and `dist/`).

### IDE Extension (`.vsix`, Local Build Only)

1. Complete the [Build from Source](#build-from-source-plugin--ide-extension) steps above (`npm ci` and `npm run build`), then package the extension with `npm run package`.
2. Open **Antigravity** or **VS Code**, open the Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`), and run **`Extensions: Install from VSIX...`** to select the generated `.vsix` file.

---

## Configuration

Open Settings (`Cmd+,` / `Ctrl+,`) or click the gear icon in the VibeGuard Dashboard:

| Setting                                      | Default                                                               | Description                                                                |
| :------------------------------------------- | :-------------------------------------------------------------------- | :------------------------------------------------------------------------- |
| `vibeguard.language`                         | `"auto"`                                                              | Switch UI, Radar diagnostics, and prompts between `auto`, `en`, and `fr`.  |
| `vibeguard.blastRadius.warnFiles`            | `5`                                                                   | Modified file count threshold for `warning` Blast Radius status.           |
| `vibeguard.blastRadius.criticalFiles`        | `10`                                                                  | Modified file count threshold for `critical` Blast Radius status.          |
| `vibeguard.blastRadius.warnDeletedLines`     | `250`                                                                 | Deleted line count threshold for `warning` Blast Radius status.            |
| `vibeguard.blastRadius.criticalDeletedLines` | `500`                                                                 | Deleted line count threshold for `critical` Blast Radius status.           |
| `vibeguard.sensitivePaths`                   | `["**/.env*", "**/auth/**", "**/migrations/**", "package.json", ...]` | Glob patterns that elevate Blast Radius when modified.                     |
| `vibeguard.radar.debounceMs`                 | `300`                                                                 | Debounce delay (ms) before running Radar checks on document change.        |
| `vibeguard.autoSnapshot.enabled`             | `true`                                                                | Enable automatic isolated Git snapshots before agent edit waves.           |
| `vibeguard.autoSnapshot.cooldownMs`          | `120000`                                                              | Minimum interval (ms) between automatic snapshots.                         |
| `vibeguard.autoSnapshot.maxRetained`         | `20`                                                                  | Maximum number of `auto` snapshots retained (`manual` & backups are kept). |

---

## Privacy and Performance

- **Local Static Analysis**: Git checks, Radar scans, and `PRD.md` health evaluations run locally on your machine.
- **No Telemetry**: VibeGuard collects no telemetry. Network calls are limited to explicit, user-triggered GitHub API actions (`.gitignore` templates, repository creation, and security/workflow setup).
- **Low Overhead**: Asynchronous, debounced scans with automatic exclusions (`node_modules`, `.git`, `dist`, `.next`, `build`, `coverage`, etc.).
