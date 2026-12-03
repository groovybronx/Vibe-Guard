<div align="center">

<img src="assets/icon.png" alt="VibeGuard" width="84" height="84" />

# VibeGuard

**The 100% local workflow companion, security radar, and MCP App cockpit for AI-assisted coding.**

Ship fast with AI agents in **Antigravity** (IDE, 2.0, & `agy` CLI) and **VS Code** — from an empty folder to production, without leaking secrets, triggering runaway API bills, or losing control of your codebase.

![100% Local](https://img.shields.io/badge/privacy-100%25_local-1f883d?style=flat-square)
![Zero LLM Calls](https://img.shields.io/badge/AI_cost-0_LLM_calls-0969da?style=flat-square)
![Scan Latency](https://img.shields.io/badge/scan_speed-%3C_150ms-bf8700?style=flat-square)
![Polyglot](https://img.shields.io/badge/stacks-polyglot-8250df?style=flat-square)
![Localization](https://img.shields.io/badge/i18n-EN_%7C_FR-8250df?style=flat-square)

[Why VibeGuard](#why-vibeguard) · [Dual Architecture (v2)](#dual-architecture-v2) · [Features](#features) · [Living Architecture Map](#living-architecture-map) · [Installation](#installation) · [Privacy](#privacy-and-performance)

</div>

---

## Why VibeGuard

AI coding agents can build features in minutes, but without structure and guardrails a single bad prompt can silently break a repository, skip planning, or expose sensitive credentials. VibeGuard sits quietly in your workflow and catches failure modes before they cost you time or money.

| Problem                                                    | How VibeGuard solves it                                                                           |
| :--------------------------------------------------------- | :------------------------------------------------------------------------------------------------ |
| Starting from a vague idea with no structure               | **PRD Compass & Kickoff** (`vibeguard-kickoff` / `vibeguard-milestone`) keeps docs & plan aligned |
| Missing `.gitignore`, `.editorconfig`, or secret hooks     | **Polyglot Setup Guard** configures stack-aware tooling, **Lefthook**, and **Gitleaks**           |
| An agent overwrites 15 files with no clean backup          | **Isolated Git Snapshots** & **1-Click Rollback** without polluting `main`                        |
| Hardcoded API keys or `.env` files pushed to GitHub        | **Local Security Radar** & **Public Push Guard** block leaks before they happen                   |
| A broken `useEffect` triggers an infinite API billing loop | **Cost Loop Detection** flags runaway calls on save in `< 150ms`                                  |
| Endless _"it doesn't work"_ debug loops with your AI agent | **Surgical Debug Packager** builds a clean, redacted _Hypothesis → Cause → Minimal Fix_ prompt    |
| Hard to see how files, modules, and APIs connect           | **Living Architecture Map** in your bottom panel (_Modules_, _Focus_, and _File_ views)           |

---

## Dual Architecture (v2)

VibeGuard v2 combines two complementary surfaces powered by a shared, pure-TypeScript core (`src/core/`):

1. **Antigravity Native Plugin (`plugin/`)**:
   - **MCP App Cockpit (`vibeguard_cockpit`)**: Interactive side-pane / full-page dashboard showing project phase (`empty-folder`, `needs-kickoff`, `needs-setup`, `in-progress`, `ready-for-release`), detected stack(s), PRD progress, Git Safety Net (Snapshot / Rollback), and 1-click Setup Guard actions.
   - **Lifecycle Hooks (`hooks.json`)**: Non-blocking `SessionStart` context injection (workspace phase, stack, PRD progress) and `PreToolUse` / `PostToolUse` guardrails.
   - **Skills & Rules**: Built-in `vibeguard-kickoff`, `vibeguard-milestone`, and `AGENTS.md` guardrails.
2. **IDE Extension (`.vsix` for Antigravity & VS Code)**:
   - Real-time **Radar** inline diagnostics & Quick Fix prompts.
   - Status bar **Blast Radius** gauge & **Living Architecture Map** panel.

---

## Features

VibeGuard follows the **Setup Guard** principle: **zero visual noise**. Setup actions only appear when something is missing and disappear the moment your project is configured.

### PRD Compass & Agent Workflow

- **Project Phase Detection**: Automatically evaluates `PRD.md`, `ARCHITECTURE.md`, `README.md`, `AGENTS.md`, Git state, `.editorconfig`, and `lefthook.yml`.
- **Plan-First Guardrails**: Encourages `/plan` before implementing milestones and keeps `PRD.md` checkboxes synchronized.

### Polyglot Setup Guard — Start clean in 1 click

- **Stack Profile Registry**: Auto-detects **Node.js / TypeScript**, **Python**, **Go**, **Rust**, and generic workspaces to apply tailored configurations.
- **Workspace Quality & Stack**: Generates `.editorconfig`, stack-aware `.gitignore` (protecting `.env*`), `.vscode/settings.json` (`formatOnSave`), and `.vscode/extensions.json`.
- **Git Hooks (Lefthook + Gitleaks)**: Configures local pre-commit secret scanning, native lint/format hooks, and Conventional Commits validation — degrading gracefully if binaries are not yet installed.
- **GitHub & Release Guard**: Initializes Git/GitHub repositories with **Public Push Safety Guard**, tailored CI workflows, and `release-please` automation.

### Live Guard & Git Safety Net

- **Isolated Snapshots & 1-Click Rollback**: Stores working-tree snapshots under `refs/vibeguard/snapshots/*` (zero commit spam on `main`) and restores them with a file-impact confirmation modal and automatic `pre-rollback-backup`.
- **Real-Time Blast Radius Gauge**: Tracks modified files, deleted lines, and sensitive paths (`.env*`, `**/auth/**`, `**/migrations/**`, `package.json`, DB schemas).
- **Local Security & Cost Radar**: Runs asynchronously on save/open to flag:
  - Hardcoded API keys and `NEXT_PUBLIC_` / `VITE_` secret leaks.
  - Infinite `useEffect` fetch / AI SDK cost loops.
  - Unprotected mutative routes (`POST`/`PUT`/`DELETE`) and permissive CORS (`*` with credentials).
  - Sensitive `console.log` statements (`token`, `password`, `req.headers`).
- **Surgical Fix Prompt (Quick Fix)**: Copies a focused, minimal-diff fix prompt for the exact file and line range.

### Debug & Memory Guard

- **Surgical Debug Packager (`vibeguard.packageDebugPrompt`)**: Captures failed terminal commands via Shell Integration, strips ANSI noise, redacts secrets (`[REDACTED_BY_VIBEGUARD]`), attaches a bounded recent Git diff and active Radar alerts, and copies a structured 3-step prompt (_1. Hypothesis → 2. Root cause → 3. Minimal fix_).
- **Automatic `AGENTS.md` Sync (`vibeguard.syncAgentsMd`)**: Safely merges learned rules into `AGENTS.md` inside `<!-- VIBEGUARD:START/END -->` markers without touching your manual rules.

---

## Living Architecture Map

Explore any codebase — from small prototypes to 500+ file repositories — directly in your **bottom panel** (next to _Terminal_ and _Output_) or in a full editor tab.

- **Modules View**: Top-down 2D graph grouping files into logical units with weighted import arrows and automatic circular dependency detection.
- **Focus View**: Centers on your active editor file with an adjustable **Depth slider (1–4)**, color-coded edges (_Outgoing_, _Incoming_, _External APIs_, _Cycles_), and live editor tracking.
- **File View**: Instant breakdown of exported symbols (`Function`, `Class`, `Interface`, `Type`, `Variable`), _Uses_, and _Imported by_ links.

---

## Installation

### From GitHub Releases (`.vsix`)

1. Download the latest `vibeguard-*.vsix` from the [**Releases**](../../releases) page.
2. Open **Antigravity** or **VS Code**.
3. Open the Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`) and run **`Extensions: Install from VSIX...`**
4. Select the downloaded `.vsix` file.

### Build from Source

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

> **Note:** `npm run build` compiles the extension, the Antigravity plugin/MCP server, and the bundled MCP App Cockpit UI (`scripts/build-mcp-app.mjs`).

---

## Configuration

Open Settings (`Cmd+,` / `Ctrl+,`) or click the gear icon in the VibeGuard Dashboard:

| Setting              | Default  | Description                                                                                      |
| :------------------- | :------- | :----------------------------------------------------------------------------------------------- |
| `vibeguard.language` | `"auto"` | Switch UI, Radar diagnostics, and generated prompts between `auto`, `en`, and `fr` in real time. |

---

## Privacy and Performance

- **100% Local Analysis**: All Git checks, static security/cost scans, architecture graphs, and debug packagers run locally on your machine.
- **Zero LLM Calls & Zero Telemetry**: Your source code and secrets never leave your computer. _(Network calls are strictly limited to explicit, user-confirmed GitHub repository actions.)_
- **Low Overhead**: Asynchronous, debounced scans targeting `< 150ms` per file, with automatic exclusions (`node_modules`, `.git`, `dist`, `.next`, `.worktrees`, `.turbo`, etc.).
