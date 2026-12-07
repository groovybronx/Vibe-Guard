# Plan — Chantier C / F09: GitHub Security, Polyglot CI & Release Guard (`2026-12-07`)

**Type:** `fix` / `test` / `docs`
**Branch:** `feat/f09-github-security-ci-release`
**References:** `docs/plan/20261206-plugin-stabilization/plan.md` (F09)

---

## Goal Description

Harden and verify VibeGuard's F09 modules (`src/core/github/githubSecurity.ts`, `src/core/setup/githubWorkflow.ts`, `src/core/release/releaseGuard.ts`) and their Cockpit integration (`src/core/cockpit/cockpitActions.ts`), fixing edge-case bugs and closing unit and sandbox test gaps.

## Design Decisions & Guardrails

- **GitHub Security (`githubSecurity.ts`):**
  - Use consistent `?page=<n>&per_page=100` pagination from page 1 in `checkExistingVibeGuardRuleset`, and surface an explicit `failed` state if `MAX_RULESET_PAGES` is exceeded instead of silently returning `missing`.
  - Classify HTTP `404` as `failed` (missing repo or permissions) rather than `skipped-plan-limit`.
  - Harden `parseGhCliHttpOutput` against leading whitespace before `HTTP/...` and preserve `stderr` diagnostics when an HTTP >= 400 response has an empty body.
  - Guard `writeDependabotConfig` target path with `isPathWithinDirectory`.
- **Polyglot CI (`githubWorkflow.ts`):**
  - Align `.yml` / `.yaml` detection between `hasGithubWorkflow` and `writeGithubCiWorkflow` so existing `ci.yaml` is not duplicated.
  - Support optional `defaultBranch` (default `'main'`) in `buildCiWorkflowHeader`, `buildGithubCiWorkflow`, `buildPolyglotGithubCiWorkflow`, and `writeGithubCiWorkflow`.
  - Return `null` from `buildGithubCiWorkflow` when `scripts` is empty, and only emit `cache: npm` when a `package-lock.json` is present.
- **Release Guard (`releaseGuard.ts` & `cockpitActions.ts`):**
  - Scope `extractTomlVersion` to `[project]`, `[tool.poetry]`, or `[package]` sections.
  - Recognize `.github/workflows/release-please.yaml` and `.release-please-manifest.json` in `inspectReleaseSetup`.
  - Include `requirements.txt`, `setup.py`, and `Pipfile` in `RELEASE_CANDIDATE_FILES`, preserve existing release files in `executeSetupRelease`, and avoid using feature branches as the `release-please` trigger branch.

---

## Proposed Changes

### Code & Tests

- **[NEW]** `docs/plan/20261206-plugin-stabilization/f09-github-security-ci-release.md` — F09 sub-plan.
- **[MODIFY]** `docs/plan/20261206-plugin-stabilization/plan.md` — Link F09 sub-plan document.
- **[MODIFY]** `src/core/github/githubSecurity.ts` & `src/core/github/githubSecurity.test.ts` — Pagination, `404` classification, `parseGhCliHttpOutput`, path guard, and expanded tests.
- **[MODIFY]** `src/core/setup/githubWorkflow.ts` & `src/core/setup/github.test.ts` — `.yml`/`.yaml` alignment, `defaultBranch`, empty scripts / lockfile cache guards, and expanded polyglot tests.
- **[MODIFY]** `src/core/release/releaseGuard.ts`, `src/core/release/releaseGuard.test.ts`, `src/core/cockpit/cockpitActions.ts`, & `src/core/cockpit/cockpitService.test.ts` — Scoped TOML version extraction, `inspectReleaseSetup`, `executeSetupRelease` safety, and integration tests.

### `[DELETE]` / Cleanup

- Cleanup: None.

#### Execution Checklist

- [x] Create `feat/f09-github-security-ci-release` branch and persist F09 plan
- [x] Harden `githubSecurity.ts` and expand `githubSecurity.test.ts`
- [x] Harden `githubWorkflow.ts` and expand `github.test.ts`
- [x] Harden `releaseGuard.ts` / `cockpitActions.ts` and expand tests
- [x] Run `typecheck`, `lint`, `test`, `build`, `graph-it`, and sandbox verification

---

## Verification Plan

### Automated Tests & Static Checks

- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run build`
- `graph-it scan && graph-it tool scan_dead_code`

### Sandbox End-to-End Verification

- In a temporary Git repository, verify `.github/dependabot.yml`, `.github/workflows/ci.yml`, `release-please.yml`, `release-please-config.json`, `.release-please-manifest.json`, and `CHANGELOG.md` generation and non-overwrite idempotency.
