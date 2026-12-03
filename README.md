<div align="center">

<img src="assets/icon.png" alt="VibeGuard" width="84" height="84" />

# VibeGuard

**The 100% local safety net, security radar, and architecture cockpit for AI-assisted coding.**

Ship fast with AI agents in **Antigravity** and **VS Code** — without leaking secrets, triggering runaway API bills, or losing control of your codebase.

![100% Local](https://img.shields.io/badge/privacy-100%25_local-1f883d?style=flat-square)
![Zero LLM Calls](https://img.shields.io/badge/AI_cost-0_LLM_calls-0969da?style=flat-square)
![Scan Latency](https://img.shields.io/badge/scan_speed-%3C_150ms-bf8700?style=flat-square)
![Localization](https://img.shields.io/badge/i18n-EN_%7C_FR-8250df?style=flat-square)

[Why VibeGuard](#why-vibeguard) · [Features](#features) · [Architecture Map](#living-architecture-map) · [Installation](#installation) · [Privacy](#privacy-and-performance)

</div>

---

## Why VibeGuard

AI coding agents can build features in minutes, but a single bad prompt can silently break a repository or expose sensitive credentials. VibeGuard sits quietly in your IDE and catches the common failure modes before they cost you time or money.

| Problem                                                    | How VibeGuard solves it                                                                        |
| :--------------------------------------------------------- | :--------------------------------------------------------------------------------------------- |
| An agent overwrites 15 files with no clean backup          | **Isolated Git Snapshots** & **1-Click Rollback** without polluting `main`                     |
| Hardcoded API keys or `.env` files pushed to GitHub        | **Local Security Radar** & **Public Push Guard** block leaks before they happen                |
| A broken `useEffect` triggers an infinite API billing loop | **Cost Loop Detection** flags runaway calls on save in `< 150ms`                               |
| Endless _"it doesn't work"_ debug loops with your AI agent | **Surgical Debug Packager** builds a clean, redacted _Hypothesis → Cause → Minimal Fix_ prompt |
| Hard to see how files, modules, and APIs connect           | **Living Architecture Map** in your bottom panel (_Modules_, _Focus_, and _File_ views)        |

---

## Preview

<!--
<div align="center">
  <img src="docs/screenshots/cockpit-and-map.png" alt="VibeGuard Modular Cockpit and Architecture Map" width="90%" />
</div>
-->

> Add screenshots to `docs/screenshots/` and uncomment the block above to showcase the Modular Cockpit and Architecture Map directly on GitHub.

---

## Features

VibeGuard follows the **Setup Guard** principle: **zero visual noise**. Setup actions only appear when something is missing and disappear the moment your project is configured.

### Setup Guard — Start clean in 1 click

- **Git Init (`vibeguard.initGit`)**: Initializes `main`, creates a safe `.gitignore`, and makes your first clean commit.
- **`.env` Protection (`vibeguard.protectEnv`)**: Adds `.env` and `.env.*` to `.gitignore` without overwriting existing rules.
- **F5 Debug Config (`vibeguard.initDebugConfig`)**: Auto-detects your stack (**Next.js**, **Vite**, **Node.js**, **Python**, **VS Code Extension**) and generates a ready-to-run `.vscode/launch.json`.
- **GitHub Guard (`vibeguard.initGithubRepo` & `vibeguard.initGithubWorkflow`)**:
  - Creates a **Private** or **Public** GitHub repository directly from the IDE.
  - **Public Push Safety Guard**: Blocks public creation/push if `.env` is exposed or critical secrets are detected.
  - Generates a `.github/workflows/ci.yml` tailored strictly to the scripts present in your `package.json`.
- **Release & Changelog Guard (`vibeguard.initReleaseGuard`)**: Appears once Git + a GitHub remote are connected and generates `.github/workflows/release-please.yml`, `release-please-config.json`, `.release-please-manifest.json`, and an initial `CHANGELOG.md` (without overwriting existing changelogs), paired with a **Conventional Commits** rule in `AGENTS.md` and an automatic Pre-flight check.

### Live Guard — Code fast without breaking things

- **Isolated Snapshots & 1-Click Rollback**: Stores working-tree snapshots under `refs/vibeguard/snapshots/` (zero commit spam on `main`) and restores them with a file-impact confirmation modal and automatic pre-rollback backup.
- **Real-Time Blast Radius Gauge**: Status bar and Cockpit gauge tracking modified files, deleted lines, and sensitive paths (`.env*`, `**/auth/**`, `**/migrations/**`, `package.json`, DB schemas).
- **Local Security & Cost Radar**: Runs asynchronously on save/open to flag:
  - Hardcoded API keys and `NEXT_PUBLIC_` / `VITE_` secret leaks.
  - Infinite `useEffect` fetch / AI SDK cost loops.
  - Unprotected mutative routes (`POST`/`PUT`/`DELETE`) and permissive CORS (`*` with credentials).
  - Sensitive `console.log` statements (`token`, `password`, `req.headers`).
- **Surgical Fix Prompt (Quick Fix)**: Copies a focused, minimal-diff fix prompt for the exact file and line range so your AI agent fixes the issue without refactoring unrelated code.
- **Modular Cockpit**: Dedicated sidebar with a visual **Dashboard & Actions** panel, collapsible **Radar Alerts**, and a **Pre-flight Checklist** with live progress tracking.

### Debug & Memory Guard — Fix once, remember forever

- **Surgical Debug Packager (`vibeguard.packageDebugPrompt`)**: Captures failed terminal commands via Shell Integration, strips ANSI noise, redacts secrets (`[REDACTED_BY_VIBEGUARD]`), attaches a bounded recent Git diff and active Radar alerts, and copies a structured 3-step prompt (_1. Hypothesis → 2. Root cause → 3. Minimal fix_).
- **Automatic `AGENTS.md` Sync (`vibeguard.syncAgentsMd`)**: Tracks recurring Radar alerts, terminal failures, and dependency cycles, then safely merges learned rules into `AGENTS.md` inside `<!-- VIBEGUARD:START/END -->` markers without touching your manual rules.

---

## Living Architecture Map

Explore any codebase — from small prototypes to 500+ file repositories — directly in your **bottom panel** (next to _Terminal_ and _Output_) or in a full editor tab.

- **Modules View**: Top-down 2D graph grouping files into logical units with weighted import arrows and automatic circular dependency detection.
- **Focus View**: Centers on your active editor file with an adjustable **Depth slider (1–4)**, color-coded edges (_Outgoing_, _Incoming_, _External APIs_, _Cycles_), and live editor tracking.
- **File View**: Instant breakdown of exported symbols (`Function`, `Class`, `Interface`, `Type`, `Variable`), _Uses_, and _Imported by_ links.
- **Interactive Navigation**: Smooth pan & zoom, color legends, and click-to-open navigation.

---

## Installation

### From GitHub Releases (`.vsix`)

1. Download the latest `vibeguard-*.vsix` from the [**Releases**](../../releases) page.
2. Open **Antigravity** or **VS Code**.
3. Open the Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`) and run **`Extensions: Install from VSIX...`**
4. Select the downloaded `.vsix` file.

### Build from Source

```bash
git clone https://github.com/<your-username>/vibeguard.git
cd vibeguard
npm ci
npm run build
npm run package
```

---

## Configuration

Open Settings (`Cmd+,` / `Ctrl+,`) or click the gear icon in the VibeGuard Dashboard:

| Setting              | Default  | Description                                                                                      |
| :------------------- | :------- | :----------------------------------------------------------------------------------------------- |
| `vibeguard.language` | `"auto"` | Switch UI, Radar diagnostics, and generated prompts between `auto`, `en`, and `fr` in real time. |

---

## Privacy and Performance

- **100% Local Analysis**: All Git checks, static security/cost scans, architecture graphs, and debug packagers run locally on your machine.
- **Zero LLM Calls & Zero Telemetry**: Your source code and secrets never leave your computer. _(Network calls are strictly limited to explicit, user-confirmed GitHub repository creation actions.)_
- **Low Overhead**: Asynchronous, debounced scans targeting `< 150ms` per file, with automatic exclusions (`node_modules`, `.git`, `dist`, `.next`, `.worktrees`, `.turbo`, etc.).
