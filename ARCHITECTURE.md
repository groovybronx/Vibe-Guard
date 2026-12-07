# ARCHITECTURE — VibeGuard

## 1. Guiding Principles

- **Single Native Surface (Antigravity Plugin):**
  - `src/core/` contains **100% pure TypeScript business logic** shared across the plugin runtime (`src/plugin/`), testable in isolation with `vitest`.
  - `src/plugin/` + `plugin/` provide the native **Antigravity Plugin** (lifecycle hooks, skills, rules, stdio MCP server, and bundled MCP App Cockpit) for Antigravity IDE, Antigravity 2.0, and `agy` CLI.
- **Orchestrate, Don't Reinvent:** Deterministic checks delegate to standard polyglot tools (**Lefthook**, **Gitleaks**, **GitHub Security APIs**, **`.editorconfig`**, native linters/formatters, **`release-please`**) and native Antigravity primitives (`/plan`, Hooks, Skills).
- **Polyglot by Design:** A universal core paired with an extensible `StackProfile` registry (`Node.js / TypeScript`, `Python`, `Go`, `Rust`, `PHP`, `Dart / Flutter`, `.NET`, `Java / Kotlin`, and generic fallback).
- **Local Static Analysis:** Git checks, Blast Radius, doc health, and Radar scans run locally and asynchronously with bounded file/byte limits.
- **Non-Destructive Git Safety:** Snapshots live exclusively under `refs/vibeguard/snapshots/*` (never polluting `main`/`HEAD`), and rollbacks always create a `pre-rollback-backup`.

## 2. Tech Stack

- **Language:** Strict TypeScript (`noImplicitAny`, `strictNullChecks`, zero `any`), EN-only diagnostics (`src/core/i18n/en.ts`).
- **Bundlers (`esbuild`):**
  - `scripts/build-node-bundle.mjs` bundles `src/plugin/hookRunner.ts` → `plugin/dist/hook-runner.cjs` and `src/plugin/mcp/mcpServer.ts` → `plugin/dist/mcp-server.cjs`.
  - `scripts/build-mcp-app.mjs` bundles `src/plugin/mcp/app/cockpitApp.ts` into a CSP-safe, self-contained HTML file (`plugin/dist/cockpit-app.html`).
- **MCP & UI:** `@modelcontextprotocol/sdk`, `@modelcontextprotocol/ext-apps`, `zod`.
- **Static Analysis:** Compiled regexes + lightweight AST parsing (`@babel/parser`).
- **Testing & Quality:** `vitest` (unit + integration tests), ESLint, Prettier, TypeScript (`tsc --noEmit`).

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
├── core/                            # Pure TypeScript domain logic
│   ├── types.ts                     # Shared domain interfaces
│   ├── version.ts                   # Build-time injected version constant
│   ├── i18n/                        # EN diagnostic catalog (en.ts)
│   ├── fs/                          # Safe path boundary & filesystem helpers
│   ├── stacks/                      # Polyglot StackProfile registry
│   ├── docs/                        # Doc schemas, path-ref validation, PRD/plan health
│   ├── hygiene/                     # Oversized-file & structural code hygiene checks
│   ├── cockpit/                     # Unified Cockpit snapshot, Radar cache, & actions
│   ├── plugin/                      # Hook handlers, cooldowns, shell guard, workspace store
│   ├── git/                         # Git CLI wrapper, isolated snapshots, Blast Radius
│   ├── github/                      # GitHub Security APIs (Push Protection, Dependabot, CodeQL, Rulesets)
│   ├── setup/                       # .gitignore, .env guard, Lefthook+Gitleaks, Setup Guard cards, CI, quality
│   ├── radar/                       # Real-time vibecoding security & cost-loop rules
│   ├── agents/                      # Recurring rule tracker & non-destructive AGENTS.md sync
│   └── release/                     # release-please & CHANGELOG.md generator
└── plugin/                          # Antigravity Plugin runtime entrypoints
    ├── hookRunner.ts                # CLI entrypoint invoked by plugin/hooks.json
    └── mcp/
        ├── mcpServer.ts             # Stdio MCP server (vibeguard_cockpit + app-only tools)
        ├── workspaceResolution.ts   # Trusted roots, homeDir validation, & summary formatting
        └── app/                     # MCP App Cockpit frontend (cockpitApp.ts + cockpitRenderer.ts)
```

## 4. Key Data Flows

### A. Antigravity Plugin & MCP App Cockpit

1. **Lifecycle Hooks (`plugin/hooks.json` → `hookRunner.ts` → `hookHandlers.ts`):**
   - `SessionStart`, `PreToolUse`, and `Stop` record the active user workspace in `workspaceStore.ts` (`workspaces.json` in `dataDir`).
   - `SessionStart` injects a concise, non-blocking context summary (project phase, detected stack, `PRD.md` / active `plan.md` progress, code hygiene).
   - `PreToolUse` enforces calibrated `PRD.md` / `main`-branch reminders, guards destructive shell commands via `shellCommandGuard.ts`, and triggers auto-snapshots before edit waves.
   - `Stop` runs Radar + hygiene checks on modified files and reminds to verify lint/typecheck/tests and update docs when code changed.
2. **MCP Server (`mcpServer.ts` → `workspaceResolution.ts` → `cockpitService.ts`):**
   - `vibeguard_cockpit` stays strictly confined to `trustedRoots` (MCP `roots/list` + registered workspaces).
   - App-only `vibeguard_app_refresh` allows human-selected project subdirectories under `os.homedir()` (blocking `~`, `pluginRoot`, and sensitive hidden directories).
   - App-only `vibeguard_app_action` executes deterministic setup and Git actions defined in `cockpitContract.ts` and returns a refreshed `CockpitSnapshot`.
