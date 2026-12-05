# Milestone Plan — Plugin-First Parity & IDE Freeze

> **Goal:** Freeze `src/ide/`, bring the native Antigravity Plugin (`cockpitService`, `mcpServer`, `cockpitApp`, `hookHandlers`) to full parity (`setupDebug`, `syncAgents`, `githubSecurity` via `gh` CLI, `scanRadar`), and validate 100% Plugin-only operation across Antigravity IDE, Antigravity 2.0, and `agy` CLI.

---

## Execution Checklist

### 1. Branch & Baseline

- [x] Create dedicated branch `feat/plugin-first-parity` from `main`.

### 2. Core Cockpit Parity (`src/core/cockpit/`)

- [x] Add `setupDebug`, `syncAgents`, `githubSecurity` (via `gh` CLI), and `scanRadar` to `CockpitActionName` and `runCockpitAction` in `src/core/cockpit/cockpitService.ts`.
- [x] Add unit/integration tests in `src/core/cockpit/cockpitService.test.ts`.

### 3. MCP Server & Cockpit App (`src/plugin/mcp/`)

- [x] Expose `setupDebug`, `syncAgents`, `githubSecurity`, and `scanRadar` in `ACTION_ENUM` and surface action warnings in `src/plugin/mcp/mcpServer.ts`.
- [x] Map `initDebugConfig`, `syncAgentsMd`, `configureGithubSecurity`, and `scanRadar` in `src/plugin/mcp/app/cockpitApp.ts` and display returned warnings.
- [x] Add tests in `src/plugin/mcp/mcpServer.test.ts`.

### 4. Lightweight Radar Check in `Stop` Hook (`src/core/plugin/`)

- [x] Run `analyzeDocument` on dirty supported files in `handleStop` (`src/core/plugin/hookHandlers.ts`) and surface findings once (`continuationActive` guard preserved).
- [x] Add regression test in `src/core/plugin/hookHandlers.test.ts`.

### 5. Verification & Field Test (100% Plugin-Only, No `.vsix`)

- [x] Run `graph-it scan`, `graph-it review-pr --base HEAD --format toon`, `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`.
- [x] Field-test `plugin/` alone (without `.vsix`) in **Antigravity IDE**, **Antigravity 2.0**, and **`agy` CLI** (Hooks `SessionStart`/`PreToolUse`/`Stop`, 4 Skills, all Cockpit MCP actions, Snapshot/Rollback).
