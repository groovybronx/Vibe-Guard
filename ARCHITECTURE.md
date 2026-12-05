# ARCHITECTURE — VibeGuard (v2)

## 1. Guiding Principles

- **Dual Surface (Antigravity Plugin + IDE Extension + Web Preview):**
  - `src/core/` contains **100% pure business logic** with **zero `vscode` imports**, shared between the Antigravity Plugin (`src/plugin/`), the VS Code / Antigravity IDE extension (`src/ide/`), and the local Web Cockpit server (`src/web/`).
  - `src/ide/` is a thin adapter layer for editor-exclusive features (status bar Blast Radius, inline Radar diagnostics, Setup Guard accordion WebviewView, Radar TreeView).
  - `src/plugin/` + `plugin/` provide the native **Antigravity Plugin** (lifecycle hooks, skills, rules, stdio MCP server, and bundled MCP App Cockpit).
  - `src/web/` provides a standalone local HTTP server (`dist/web-server.cjs`) serving the Cockpit UI and Radar scan endpoints for browser preview.
- **Orchestrate, Don't Reinvent:** Deterministic checks delegate to standard polyglot tools (**Lefthook**, **Gitleaks**, **GitHub Security APIs**, **`.editorconfig`**, native linters/formatters, **`release-please`**) and native Antigravity primitives (`/plan`, Hooks, Skills).
- **Polyglot by Design:** A universal core paired with an extensible `StackProfile` registry (`Node.js / TypeScript`, `Python`, `Go`, `Rust`, `PHP`, `Dart / Flutter`, `.NET`, `Java / Kotlin`, and generic fallback).
- **Local Static Analysis:** Git checks, Blast Radius, and Radar scans run locally and asynchronously without blocking the main thread.
- **Non-Destructive Git Safety:** Snapshots live exclusively under `refs/vibeguard/snapshots/*` (never polluting `main`/`HEAD`), and rollbacks always create a `pre-rollback-backup` after modal confirmation.

## 2. Tech Stack

- **Language:** Strict TypeScript (`noImplicitAny`, `strictNullChecks`, zero `any`).
- **Bundlers:**
  - `esbuild` for the VS Code extension (`dist/extension.js`), Antigravity hook runner (`plugin/dist/hook-runner.cjs`), stdio MCP server (`plugin/dist/mcp-server.cjs`), and Web Cockpit server (`dist/web-server.cjs`).
  - `vite` + `vite-plugin-singlefile` (`scripts/build-mcp-app.mjs`) for the self-contained MCP App Cockpit UI (`plugin/dist/cockpit-app.html`).
- **MCP & UI:** `@modelcontextprotocol/sdk`, `@modelcontextprotocol/ext-apps`.
- **Static Analysis:** Compiled regexes + lightweight AST parsing (`@babel/parser`).
- **Testing & Quality:** `vitest` (unit + integration tests), ESLint, TypeScript (`tsc --noEmit`).

## 3. Module Layout

```text
plugin/                              # Native Antigravity Plugin package
├── plugin.json                      # Plugin manifest (logo, suggestedPrompts)
├── hooks.json                       # SessionStart, PreToolUse, Stop hooks
├── mcp_config.json                  # Stdio MCP server definition (vibeguard)
├── assets/logo.svg                  # High-contrast VibeGuard SVG icon
├── rules/AGENTS.md                  # Non-blocking VibeGuard workflow rules
└── skills/
    ├── vibeguard-kickoff/SKILL.md          # Empty-folder -> PRD & Architecture kickoff
    ├── vibeguard-milestone/SKILL.md        # Milestone execution & PRD / plan.md sync
    ├── vibeguard-git-flow/SKILL.md         # Branching, Conventional Commits & PR flow
    └── vibeguard-security-review/SKILL.md  # Pre-PR / prod security audit checklist

src/
├── core/                            # 100% pure TypeScript (zero vscode imports)
│   ├── types.ts                     # Shared domain interfaces
│   ├── i18n/                        # Bilingual EN / FR dictionaries & locale resolution
│   ├── stacks/                      # Polyglot StackProfile registry
│   ├── docs/                        # PRD.md / docs/plan / ARCHITECTURE.md / README.md / AGENTS.md health
│   ├── cockpit/                     # Unified Cockpit state & action service
│   ├── plugin/                      # Antigravity hook handlers & active workspace store
│   ├── git/                         # Git CLI wrapper, isolated snapshots, Blast Radius
│   ├── github/                      # GitHub Security APIs (Push Protection, Dependabot, CodeQL, Rulesets)
│   ├── setup/                       # .gitignore, .env guard, Lefthook+Gitleaks, Setup Guard cards, CI, quality
│   ├── radar/                       # Real-time vibecoding security & cost-loop rules
│   ├── agents/                      # Recurring rule tracker & non-destructive AGENTS.md sync
│   └── release/                     # release-please & CHANGELOG.md generator
├── ide/                             # Thin VS Code / Antigravity IDE extension layer
│   ├── extension.ts                 # Command registration & lifecycle
│   ├── config.ts                    # Typed workspace settings reader
│   ├── context.ts                   # Shared extension context & logger
│   ├── commands/                    # VS Code command handlers (git, github, radar/agents, setup)
│   ├── watchers/                    # Debounced Blast Radius & Radar watchers
│   └── ui/                          # Status bar, Diagnostics, Dashboard (Setup Guard accordion) & Radar TreeView
├── plugin/                          # Antigravity Plugin runtime entrypoints
│   ├── hookRunner.ts                # CLI entrypoint invoked by plugin/hooks.json
│   └── mcp/
│       ├── mcpServer.ts             # Stdio MCP server (vibeguard_cockpit tool + ui:// resource)
│       └── app/                     # MCP App Cockpit frontend (cockpitApp.ts + HTML/CSS)
└── web/                             # Local Web Cockpit preview server
    ├── server.ts                    # HTTP server & API endpoints (snapshot, actions, radar, docs)
    └── cockpitPage.ts               # Browser-rendered Cockpit HTML page
```

## 4. Key Data Flows

### A. Antigravity Plugin & MCP App Cockpit

1. **Lifecycle Hooks (`hooks.json` -> `hookRunner.ts` -> `hookHandlers.ts`):**
   - `SessionStart`, `PreToolUse`, and `Stop` record the active user workspace in `workspaceStore.ts` (`workspaces.json` in `dataDir`).
   - `SessionStart` injects a concise, non-blocking context summary (project phase, detected stack, `PRD.md` / active `plan.md` progress).
   - `Stop` runs Radar checks on modified files and reminds to verify lint/typecheck/tests and update docs when code changed.
2. **MCP Server (`mcpServer.ts` -> `cockpitService.ts`):**
   - Resolves the target workspace in priority order: explicit `workspacePath` -> server `--workspace` -> MCP `roots/list` -> `workspaceStore.ts` -> `process.cwd()` (excluding the plugin directory itself).
   - Serves `vibeguard_cockpit` (state inspection + 1-click actions: `createSnapshot`, `rollbackLatest`, `initGit`, `protectEnv`, `applyQuality`, `setupLefthook`, `setupCi`, `setupRelease`, `setupDebug`, `syncAgents`, `githubSecurity`, `scanRadar`) and renders `plugin/dist/cockpit-app.html`.

### B. Git Safety Net & Blast Radius

1. `blastRadius.ts` computes the current working-tree diff (excluding `node_modules`, `.git`, `dist`, `.next`, lockfiles) and flags sensitive paths (`.env*`, `**/auth/**`, `**/migrations/**`, `package.json`, DB schemas).
2. `snapshotManager.ts` creates and restores isolated snapshots under `refs/vibeguard/snapshots/*`, always creating a `pre-rollback-backup` before restoring files.

### C. Local Security & Cost Radar

1. `src/core/radar/analyzer.ts` runs registered rules (`clientEnvExposure.ts`, `costLoops.ts`) on supported files and returns typed `DiagnosticFinding` items.
2. `src/ide/ui/diagnostics.ts` publishes inline diagnostics in the editor, while `src/core/plugin/hookHandlers.ts` (`Stop` hook) and `src/plugin/mcp/mcpServer.ts` (`scanRadar`) surface findings in agent workflows.

## 5. Testing Strategy (`fixtures/` & `vitest`)

- Pure core modules (`src/core/**`), MCP server resolution (`src/plugin/mcp/mcpServer.test.ts`), IDE dashboard model (`src/ide/ui/dashboardModel.test.ts`), and the Web Cockpit server (`src/web/server.test.ts`) are tested in `vitest`.
- Every Radar rule has positive and negative test cases in `fixtures/` (`clientEnv.bad.ts` / `clientEnv.safe.ts`, `costLoops.bad.tsx` / `costLoops.safe.tsx`).
