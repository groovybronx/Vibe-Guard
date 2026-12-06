# Chantier A — Plugin-Only Slim-Down & EN-Only Simplification

**Type:** `refactor`
**Branch:** `refactor/remove-ide-web`
**Goal:** Decommission `src/ide/` and `src/web/`, remove IDE/VSIX packaging dependencies and obsolete root files, simplify `src/core/` to English-only, fold in the local `README.md` rewrite, and eliminate all orphaned code in `src/core/` without changing plugin behavior.

---

## 1. Delete Obsolete Surfaces & Root Artifacts

- [x] Delete `src/ide/` (15 files, 3,126 LOC) and `src/web/` (3 files, 1,094 LOC).
- [x] Delete `assets/` (`assets/icon.png`, `assets/sidebar-icon.svg`; keep `plugin/assets/logo.svg`).
- [x] Delete IDE/VSIX and legacy root files:
  - `package.nls.json`
  - `package.nls.fr.json`
  - `.vscodeignore`
  - `PROMPT_SESSION_1.md`
  - Local untracked `vibeguard-antigravity-*.vsix` archives

---

## 2. Simplify `src/core/` to English-Only & Remove Orphaned IDE-Only Modules

- [x] Delete `src/core/i18n/fr.ts` and `src/core/setup/githubGuard.ts`.
- [x] Inspect `src/core/setup/github.test.ts`: remove `githubGuard` tests; if the file also tests `githubWorkflow.ts`, retain only the `githubWorkflow.ts` tests (otherwise delete `github.test.ts`).
- [x] Trim `src/core/i18n/en.ts`, `src/core/i18n/index.ts`, and `src/core/i18n/i18n.test.ts`:
  - Keep only the keys actually used in `src/core/` (`radar.secrets.publicEnv.*`, `radar.costLoops.*`, `snapshot.error.*`).
  - Remove `SupportedLocale` `'fr'`, `LanguageSetting`, `resolveLocale`, `setLocale`, and `getLocale`, keeping a minimal EN-only `t(key, params)` helper.
  - Update `src/core/radar/radar.test.ts` and `src/core/git/snapshotManager.test.ts` to drop French locale tests.
- [x] Remove `locale` / French branches from:
  - `src/core/setup/setupGuard.ts` & `src/core/setup/setupGuard.test.ts`
  - `src/core/agents/ruleTracker.ts` & `src/core/agents/ruleTracker.test.ts`
  - `src/core/agents/agentsSync.ts` & `src/core/agents/agentsSync.test.ts`
  - `src/core/cockpit/cockpitService.ts` (remove `locale: 'en'` argument)
- [x] Remove IDE-only `createFetchGithubTransport` from `src/core/github/githubSecurity.ts` (and its test in `githubSecurity.test.ts`).
- [x] Check `getRecentDiffSnippet` in `src/core/git/gitClient.ts` via `graph-it tool scan_dead_code` and remove it if zero callers remain.
- [x] Remove `language` from `VibeGuardConfig` in `src/core/types.ts` if unused after `src/ide/` removal.

---

## 3. Slim `package.json` & Lockfile

- [x] Remove VS Code extension metadata from `package.json`: `engines`, `categories`, `activationEvents`, `main`, `icon`, `publisher`, `contributes`, and replace `%extension.description%` with the plain English plugin description matching `plugin/plugin.json`.
- [x] Remove `devDependencies`: `@types/vscode`, `@vscode/vsce`, and the entire `overrides` block (`glob` / `minimatch` was only required for `@vscode/vsce`).
- [x] Update `scripts` in `package.json`:
  - `build`: `npm run build:plugin && npm run build:mcp`
  - `build:plugin`: `esbuild src/plugin/hookRunner.ts --bundle --minify --outfile=plugin/dist/hook-runner.cjs --format=cjs --platform=node --sourcemap`
  - `build:mcp`: `esbuild src/plugin/mcp/mcpServer.ts --bundle --minify --outfile=plugin/dist/mcp-server.cjs --format=cjs --platform=node --sourcemap && node scripts/build-mcp-app.mjs`
  - `lint`: `eslint src` (remove legacy `--ext .ts`)
  - Remove `dev`, `start`, `build:web`, `package`, and `watch` (or point `watch` to `npm run build -- --watch` if needed).
- [x] Refresh `package-lock.json` cleanly via `npm install --package-lock-only` (or `npm install`).

---

## 4. Fold In & Align `README.md`

- [x] Keep the current local `README.md` rewrite, and remove remaining references to `src/ide/`, `src/web/`, `dist/extension.js`, `dist/web-server.cjs`, `npm run dev`, and the `EN | FR` localization badge.

---

## 5. Verification Gates

- [x] Run `graph-it scan && graph-it tool scan_dead_code` → confirm **0 unused symbols in `src/`** (only `fixtures/`).
- [x] Run `npm run typecheck && npm run lint && npm test && npm run build` → confirm all pass with zero errors/warnings.
- [x] Verify all 6 artifacts checked by `.github/workflows/ci.yml` (`plugin/plugin.json`, `plugin/hooks.json`, `plugin/mcp_config.json`, `plugin/dist/cockpit-app.html`, `plugin/dist/hook-runner.cjs`, `plugin/dist/mcp-server.cjs`) exist, are non-empty, and record before/after bundle sizes.
