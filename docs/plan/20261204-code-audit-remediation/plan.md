# Remediation & Refactoring Plan — VibeGuard Code Audit (2026-12-04)

> **Scope:** Code-level remediation of all Critical, High, Medium, and Low findings identified in the 2026-12-04 codebase audit, mapped with **Graph-It-Live** (`v1.21.3`, index `64` files / `130` edges, `0` cycles).
> **Rule:** Every lot has a sealed file scope. No application code is modified until the user approves this plan (or a specific lot).

---

## Graph-It-Live Baseline (Phase 1 Map)

- **Index:** `64` files analyzed (`0` skipped, `0` out-of-root imports), `130` edges.
- **Architecture cycles:** `0` cycles confirmed on `src/core/stacks/stackRegistry.ts` and `src/core/cockpit/cockpitService.ts`.
- **Dead exported symbols (`scan_dead_code`):** `0` dead exports in `src/core/` and `src/plugin/` (only `fixtures/*.ts` and VS Code `activate`/`deactivate` entrypoints).
- **High fan-in hubs:**
  - `src/core/stacks/stackRegistry.ts`: `17` referencing files (`agentsSync`, `cockpitService`, `docHealth`, `githubSecurity`, `githubWorkflow`, `gitignoreGenerator`, `hooksGuard`, `workspaceQuality`, `extension`, `mcpServer`, + `7` test files).
  - `src/core/git/gitClient.ts`: `6` direct callers (`blastRadius`, `snapshotManager`, `cockpitService`, `hookHandlers`, `extension`, `gitClient.ts` helper) + transitive `hookRunner` & `mcpServer`.
  - `src/core/git/snapshotManager.ts`: `4` callers (`cockpitService`, `hookHandlers`, `extension`, `snapshotManager.test.ts`).
  - `src/core/setup/hooksGuard.ts`: `4` callers (`cockpitService`, `docHealth`, `extension`, `hooksGuard.test.ts`).
  - `src/core/cockpit/cockpitService.ts`: `3` callers (`mcpServer`, `cockpitApp`, `cockpitService.test.ts`).

---

## Lot 1 — Git Safety Net Reliability (`gitClient`, `snapshotManager`, `blastRadius`)

**Goal:** Eliminate snapshot data loss (untracked files, label overwrite race), option/path-quoting bugs, and silent Git failures.

### Impact Map (Graph-It-Live)

- **Primary targets:** `src/core/git/gitClient.ts`, `src/core/git/snapshotManager.ts`, `src/core/git/blastRadius.ts`
- **Direct callers/importers:** `src/core/cockpit/cockpitService.ts`, `src/core/plugin/hookHandlers.ts`, `src/ide/extension.ts`
- **Tests to update/add:** `src/core/git/snapshotManager.test.ts`, `src/core/git/blastRadius.test.ts` (add `gitClient.test.ts` if needed)

### Scoped Tasks

- [x] **1.1 Fix `SnapshotManager.createSnapshot` in-flight race & label preservation** (`src/core/git/snapshotManager.ts`)
  - Scope: `SnapshotManager.createSnapshot` (lines 31-41), `pruneAutoSnapshots` (lines 143-145), `getImpactedFiles` & `rollbackToSnapshot` (lines 165, 201).
  - Change: Serialize concurrent calls via a mutex queue (or track requested `label` so `'pre-rollback-backup'` / `'manual'` never coalesce into an in-flight `'auto'` promise); change `snap.message.includes('vibeguard:auto:')` to `.startsWith('vibeguard:auto:')`; validate `ref.startsWith('refs/vibeguard/snapshots/')` before passing to `git diff` / `git checkout`.
- [x] **1.2 Capture untracked files in `SnapshotManager.createSnapshotInternal` & surface errors** (`src/core/git/snapshotManager.ts`, `src/core/git/gitClient.ts`)
  - Scope: `createSnapshotInternal` (lines 54-82) and `GitClient` helper for temporary `GIT_INDEX_FILE` / `git stash create --include-untracked` or `write-tree` snapshot.
  - Change: Ensure untracked dirty files are included in the snapshot tree so `filesCount` matches actual snapshotted content and `pre-rollback-backup` is created even when only untracked files exist. Distinguish clean working tree from Git execution errors (`throw` / structured error instead of returning `null`).
- [x] **1.3 Use NUL-delimited (`-z`) Git parsing & explicit error propagation in `GitClient` & `BlastRadius`** (`src/core/git/gitClient.ts`, `src/core/git/blastRadius.ts`)
  - Scope: `GitClient.getNumstatDiff`, `getDirtyFiles`, `getUntrackedFiles`, `initRepository`, `addRemoteAndPush` (`src/core/git/gitClient.ts:120, 163-269`); `parseNumstat`, `globToRegExp`, `matchesSensitivePath` (`src/core/git/blastRadius.ts:59-145`).
  - Change: Switch `status --porcelain=v1 -z`, `ls-files -z`, and `diff --numstat -z` to NUL-delimited parsing; add `--` before branch/remote args; collapse consecutive `**` in `globToRegExp` and precompile sensitive path regexes once per `evaluateBlastRadius` call (fixing ReDoS risk); propagate or explicitly type Git command failures instead of silent `''`/`[]`/`null`.
- [x] **1.4 Add regression tests** (`src/core/git/snapshotManager.test.ts`, `src/core/git/blastRadius.test.ts`)
  - Scope: Concurrent `'auto'` + `'pre-rollback-backup'` calls, untracked-only snapshot + rollback, filenames with spaces/non-ASCII, consecutive `**/**` glob performance.

---

## Lot 2 — Cross-Platform Hooks, YAML Escaping & Setup Correctness (`setup/`, `stacks/`, `release/`, `docs/`)

**Goal:** Make Lefthook hooks valid YAML and cross-platform, unify stack detection on `stackRegistry.ts`, and remove silent file-read fallbacks that risk overwriting files.

### Impact Map (Graph-It-Live)

- **Primary targets:** `src/core/setup/hooksGuard.ts`, `src/core/stacks/stackRegistry.ts`, `src/core/setup/githubWorkflow.ts`, `src/core/setup/workspaceQuality.ts`, `src/core/setup/setupGuard.ts`, `src/core/setup/envGuard.ts`, `src/core/setup/gitignoreGenerator.ts`, `src/core/setup/debugConfig.ts`, `src/core/release/releaseGuard.ts`, `src/core/docs/docHealth.ts`
- **Shared utility to extract:** `src/core/fs/fsHelpers.ts` (single `fileExists`, `readFileIfExists` distinguishing `ENOENT` from `EACCES`/`EBUSY`, `parseJsonc` or safe JSON reader)
- **Tests to update:** `hooksGuard.test.ts`, `setupGuard.test.ts`, `workspaceQuality.test.ts`, `setup.test.ts`, `github.test.ts`, `releaseGuard.test.ts`, `docHealth.test.ts`, `stackRegistry.test.ts`

### Scoped Tasks

- [x] **2.1 Fix `hooksGuard.ts` YAML escaping & Windows/Node binary guard** (`src/core/setup/hooksGuard.ts`, `src/core/stacks/stackRegistry.ts`)
  - Scope: `wrapCommandWithBinaryGuard` (lines 100-108), `buildLefthookConfig` (lines 115-165), `STACK_PROFILES.nodejs` (`node-eslint`, `node-prettier`).
  - Change: Properly escape backslashes before double-quotes in YAML (`\` → `\\`, `"` → `\"`) or use YAML literal/single-quoted blocks; sanitize interpolated binary/hint strings; check `./node_modules/.bin/<tool>` (or `.cmd` on `win32`) for `eslint`/`prettier` instead of `command -v npx` alone, and support cross-platform execution without assuming POSIX `sh -c` on `win32`.
- [x] **2.2 Centralize safe FS helpers & eliminate `ENOENT`-masking `catch` blocks** (`src/core/fs/fsHelpers.ts` + `envGuard.ts`, `gitignoreGenerator.ts`, `workspaceQuality.ts`, `setupGuard.ts`, `hooksGuard.ts`, `githubWorkflow.ts`, `debugConfig.ts`, `cockpitService.ts`, `docHealth.ts`)
  - Scope: Replace the 7 duplicate `fileExists`/`pathExists` helpers and all `readFile().catch(() => null)` blocks with `readFileIfExists(path)` that returns `null` **only** on `ENOENT` and rethrows `EACCES`/`EISDIR`/`EBUSY`.
- [x] **2.3 Unify stack detection on `stackRegistry.ts` & fix `releaseGuard` / `debugConfig` / `githubWorkflow`** (`src/core/stacks/stackRegistry.ts`, `src/core/release/releaseGuard.ts`, `src/core/setup/debugConfig.ts`, `src/core/setup/githubWorkflow.ts`)
  - Scope: Consume `StackProfile.releasePleaseType` in `releaseGuard.ts`; route `debugConfig.ts` stack detection through `detectWorkspaceStacks`; align `githubWorkflow.ts` (`hasGithubWorkflow` checking actual CI workflows vs `release-please.yml`, installing Python `requirements.txt`/`pyproject.toml` before `pytest`, aligning PHP tooling with `stackRegistry.ts`, deduplicating Node PM steps).
- [x] **2.4 Fix `workspaceQuality.ts` JSONC, `setupGuard.ts` / `envGuard.ts` `.gitignore`, and `docHealth.ts` parsing** (`workspaceQuality.ts`, `setupGuard.ts`, `envGuard.ts`, `docHealth.ts`)
  - Scope: Strip JSONC comments/trailing commas before `JSON.parse` in `mergeVscodeSettings` / `mergeVscodeExtensions`; handle `.env*` negations (`!.env`) and redundant `.env.*` appends in `setupGuard.ts` / `envGuard.ts`; ignore fenced code blocks in `parsePrdProgress`, sort `YYYYMMDD-*` plans properly in `findActivePlan`, and either consume or remove `structureWarnings`.

---

## Lot 3 — Plugin, MCP Server & Security Hardening (`core/plugin/`, `core/github/`, `core/cockpit/`, `plugin/`)

**Goal:** Eliminate state-file races, fix `EPIPE` in `gh` transport, secure MCP `workspacePath`, and bring MCP Cockpit to parity with real workspace metrics.

### Impact Map (Graph-It-Live)

- **Primary targets:** `src/core/plugin/hookHandlers.ts`, `src/core/plugin/workspaceStore.ts`, `src/core/github/githubSecurity.ts`, `src/core/cockpit/cockpitService.ts`, `src/plugin/mcp/mcpServer.ts`, `src/plugin/mcp/app/cockpitApp.ts`
- **Direct callers/importers:** `src/plugin/hookRunner.ts`, `src/ide/extension.ts` (`githubSecurity.ts`)
- **Tests to update:** `hookHandlers.test.ts`, `workspaceStore.test.ts`, `githubSecurity.test.ts`, `cockpitService.test.ts`, `mcpServer.test.ts`

### Scoped Tasks

- [x] **3.1 Fix hook state races & `PLUGIN_DATA` resolution** (`src/core/plugin/hookHandlers.ts`, `src/core/plugin/workspaceStore.ts`)
  - Scope: `resolvePluginDataDir` usage in `handlePreToolUse` (lines 349, 364), atomic write (`writeFile` temp + `rename`) + lockfile/retry on `workspaces.json`, `vibeguard-autosnap-state.json`, `vibeguard-branch-reminder-state.json`; fix `isDocumentationOrConfigPath('')` returning `true` when path is missing; broaden `isDestructiveShellCommand` for `rm -r -f .git`.
- [x] **3.2 Harden `githubSecurity.ts`** (`src/core/github/githubSecurity.ts`)
  - Scope: `createGhCliTransport` (lines 356-397) and `parseGithubOwnerRepo` (lines 65-77), `configureGithubRepoSecurity` (lines 241-268).
  - Change: Attach `child.stdin.on('error', ...)` to prevent unhandled `EPIPE`; parse the final HTTP response block on redirects; pass `--` before `endpoint`; anchor `github.com` host matching in `parseGithubOwnerRepo`; handle ruleset pagination / non-silent JSON parse errors.
- [x] **3.3 Harden `mcpServer.ts` & complete `cockpitService.ts` parity** (`src/plugin/mcp/mcpServer.ts`, `src/core/cockpit/cockpitService.ts`, `src/plugin/mcp/app/cockpitApp.ts`)
  - Scope: Validate `workspacePath` in `mcpServer.ts` against `mcpRoots` or registered workspaces (or require explicit confirmation/allowlist); replace hardcoded `criticalSecretsCount: 0` / `pendingAgentsRuleCount: 0` in `cockpitService.ts` with real Radar + `ruleTracker` counts; reuse `inspectReleaseSetup` and detect real default branch in `setupRelease`; reuse `detectExternalTools` in `buildUnresolvedSnapshot` (no hardcoded `brew install`); fix Windows/Linux path formatting in `cockpitApp.ts`; remove dead `setupActions` if unused.

---

## Lot 4 — Radar, `ruleTracker` & `agentsSync` Fixes (`core/radar/`, `core/agents/`)

**Goal:** Fix AST/regex detection gaps, eliminate daily `AGENTS.md` churn, and fix combined `ruleTracker` thresholds.

### Impact Map (Graph-It-Live)

- **Primary targets:** `src/core/radar/analyzer.ts`, `src/core/radar/rules/clientEnvExposure.ts`, `src/core/radar/rules/costLoops.ts`, `src/core/agents/agentsSync.ts`, `src/core/agents/ruleTracker.ts`
- **Direct callers/importers:** `src/ide/extension.ts`, `src/core/cockpit/cockpitService.ts` (post Lot 3)
- **Tests to update:** `src/core/radar/radar.test.ts`, `src/core/agents/agentsSync.test.ts`, `src/core/agents/ruleTracker.test.ts`

### Scoped Tasks

- [x] **4.1 Harden `analyzer.ts` & Radar rules** (`analyzer.ts`, `clientEnvExposure.ts`, `costLoops.ts`)
  - Scope: Log/surface rule errors in `analyzeDocument` and handle `EACCES`/`ENOENT` per-directory in `collectWorkspaceRadarFiles`; add `/g` loop + bracket/destructuring support in `clientEnvExposure.ts`; add early-exit flag in `costLoops.ts` AST walker and support `OptionalCallExpression` / `OptionalMemberExpression` + `useEffect(fn, undefined)`.
- [x] **4.2 Fix `ruleTracker.ts` & `agentsSync.ts`** (`ruleTracker.ts`, `agentsSync.ts`)
  - Scope: Group by `template.id` and sum counts _before_ checking `effectiveThreshold` in `deriveRecommendedRules`; validate `package.json` shape (`typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)`) and distinguish `ENOENT` vs parse errors; preserve CRLF line endings and avoid daily date churn in `hasSyncChanges`.

---

## Lot 5 — IDE Extension Decomposition & Cleanup (`src/ide/`)

**Goal:** Fix Radar/BlastRadius IDE bugs, eliminate `extension.ts` monolith (`1,481` lines), and deduplicate IDE vs `cockpitService`.

### Impact Map (Graph-It-Live)

- **Primary targets:** `src/ide/extension.ts`, `src/ide/ui/dashboardViewProvider.ts`, `src/ide/ui/dashboardModel.ts`
- **New internal modules (same layer `src/ide/`):** `src/ide/commands/*.ts` (git, github, setup, radar/agents), `src/ide/watchers/*.ts`
- **Tests to update:** `src/ide/ui/dashboardModel.test.ts`

### Scoped Tasks

- [x] **5.1 Fix `extension.ts` Radar/BlastRadius/Lifecycle bugs** (`src/ide/extension.ts`, `src/ide/ui/dashboardViewProvider.ts`)
  - Scope: Filter `runRadarForDocument` with `shouldIgnoreUri(document.uri, workspaceRoot)`; clear diagnostics & debounce timers on `onDidCloseTextDocument`; add sequence counter/mutex to `refreshBlastRadius()`; dispose per-view listeners inside `onDidDispose` in `DashboardViewProvider`; remove duplicate `outputChannel.dispose()` in `deactivate()`.
- [x] **5.2 Decompose `extension.ts` & delegate Setup/Release/Quality to `cockpitService.ts`** (`src/ide/extension.ts` → `src/ide/commands/*`)
  - Scope: Extract the 18 command registrations into domain command modules; route `setupRelease`, `setupLefthook`, `applyQuality`, `initGit`, `protectEnv` through `cockpitService.ts`; deduplicate `initGithubRepo` / `configureGithubSecurity` auth/security flow; remove dead `setupActions` & unused CSS classes in `dashboardModel.ts` / `dashboardViewProvider.ts`.

---

## Lot 6 — CI/CD, `.vscodeignore` Packaging & Release Pipeline (`.github/workflows/`, `.vscodeignore`)

**Goal:** Fix broken `release-please` tag matching, stop double CI triggers, and strip dev/CI files from `.vsix`.

### Scoped Tasks

- [x] **6.1 Fix `.github/workflows/release.yml` & rationalize `ci.yml`**
  - Scope: `.github/workflows/release.yml` (match `vibeguard-antigravity-v*` tags), `.github/workflows/ci.yml` (avoid duplicate runs on internal PRs via `concurrency` + branch filters, add `npm audit --audit-level=high` and `npx vsce package --out /tmp/test.vsix` check).
- [x] **6.2 Clean `.vscodeignore` & workspace hygiene**
  - Scope: `.vscodeignore` (exclude `doc/`, `.github/`, `scripts/`, `release-please-config.json`, `.release-please-manifest.json`, `CHANGELOG.md` if unneeded, `*.vsix`); verify via `npx vsce ls`.

---

## Verification Gate (Per Lot, Mandatory)

After each lot:

1. `graph-it scan`
2. `graph-it review-pr --base HEAD --format toon` (verify 0 breaking errors, 0 new cycles, 0 unintended unused exports)
3. `npm run typecheck && npm run lint && npm test && npm run build`
4. Update `- [x]` checkboxes in `docs/plan/20261204-code-audit-remediation/plan.md`.
