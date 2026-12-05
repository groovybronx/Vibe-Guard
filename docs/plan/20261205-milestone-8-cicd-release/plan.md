# Milestone Plan — Jalon 8 : Chaîne CI/CD, Release Please & Alignement Générateurs

> **Goal:** Rationaliser la chaîne CI/CD de VibeGuard (plugin-first sans `.vsix`, zéro duplication, `plugin/plugin.json` + badge `README.md` synchronisés via `release-please`, CodeQL Default Setup conservé), et reporter les mêmes bonnes pratiques dans les générateurs VibeGuard (`githubWorkflow.ts`, `releaseGuard.ts`).

---

## Execution Checklist

### 1. Branch & Local Hygiene

- [x] Create dedicated branch `chore/milestone-8-cicd-release` from `main` (preserving local edits on `CHANGELOG.md` and `plugin/skills/vibeguard-kickoff/SKILL.md`).

### 2. Version Sync & Release Please (`release-please-config.json`, `plugin/plugin.json`, `README.md`)

- [x] Add `extra-files` in `release-please-config.json` to keep `plugin/plugin.json` (`$.version`) and the version badge in `README.md` synchronized on every release.
- [x] Align `plugin/plugin.json` version to `0.14.0` and add the version badge to `README.md`.

### 3. CI/CD Workflows (`.github/workflows/ci.yml`, `release-please.yml`, `release.yml`)

- [x] Refactor `.github/workflows/ci.yml` as a reusable workflow (`workflow_call`) + `pull_request` (`main`) + `push` (`main` with `paths-ignore` for docs-only): run `npm audit --audit-level=high`, `typecheck`, `lint`, `test`, `build`, and verify `plugin/dist/` artifacts (`cockpit-app.html`, `hook-runner.cjs`, `mcp-server.cjs`) — removing `vsce package`.
- [x] Update `.github/workflows/release-please.yml` to support `workflow_dispatch` in addition to `push` on `main`.
- [x] Refactor `.github/workflows/release.yml` (on tag `vibeguard-antigravity-v*`) to reuse `ci.yml`, package `vibeguard-plugin-*.zip` and attach it to the GitHub Release — removing `.vsix` packaging and duplicate test runs.
- [x] Keep GitHub **CodeQL Default Setup** and **Dependabot** untouched (native dynamic workflows).

### 4. Align VibeGuard Generators (`src/core/setup/githubWorkflow.ts`, `src/core/release/releaseGuard.ts`)

- [x] Update `githubWorkflow.ts` to include `concurrency` (`cancel-in-progress` on PRs) and clean `pull_request` / `push` triggers without redundant runs.
- [x] Update `releaseGuard.ts` to include `workflow_dispatch` alongside `push` on the default branch in the generated `release-please.yml`.
- [x] Update/add unit tests in `src/core/setup/github.test.ts` and `src/core/release/releaseGuard.test.ts`.

### 5. Verification & Docs Sync

- [x] Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and `graph-it scan` / `graph-it review-pr`.
- [x] Verify generated `plugin/dist/` artifacts (`cockpit-app.html`, `hook-runner.cjs`, `mcp-server.cjs`).
- [x] Update `PRD.md` (Jalon 8 progress).
