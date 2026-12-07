---
name: vibeguard-git-flow
description: >-
  Use when creating a branch, committing changes, opening a Pull Request, or
  syncing main after merge. Enforces clean branch prefixes, Conventional Commits
  for release-please, Squash & Merge, and safe local resynchronization.
---

# VibeGuard Git Flow — Branches, Commits & Pull Requests

Keep `main` clean, releasable, and protected. Never push unreviewed code directly to `main` when a remote `origin` is configured.

## 1. Branch Naming

When a remote `origin` is configured, always create a short-lived branch from an up-to-date `main` (or `master`) before implementing a feature or fix (skip `git pull origin` in local-only repositories without `origin`):

| Prefix      | Usage                                      | Example                         |
| :---------- | :----------------------------------------- | :------------------------------ |
| `feat/`     | New feature or milestone                   | `feat/oauth-google-login`       |
| `fix/`      | Bug fix                                    | `fix/stripe-webhook-signature`  |
| `debug/`    | Temporary investigation or diagnostic work | `debug/ci-flaky-timeout`        |
| `refactor/` | Code restructuring without behavior change | `refactor/extract-auth-service` |
| `docs/`     | Documentation-only updates                 | `docs/update-architecture`      |
| `chore/`    | Tooling, dependencies, CI configuration    | `chore/upgrade-eslint`          |

```bash
git checkout main && git pull origin main
git checkout -b feat/<short-slug>
```

## 2. Conventional Commits (`release-please`)

Write commit messages in English following **Conventional Commits** (`type: description` or `type(scope): description`) so `release-please` and `CHANGELOG.md` stay accurate. When **Lefthook** is configured, the `commit-msg` hook validates this format locally:

- `feat: ...` -> Minor version bump
- `fix: ...` -> Patch version bump
- `feat!: ...` or `BREAKING CHANGE:` -> Major version bump
- `refactor: ...`, `docs: ...`, `chore: ...`, `test: ...` -> No release bump unless combined with `feat`/`fix`

## 3. Pre-PR Verification & Pull Request

1. Run the project's full verification suite (`typecheck`, `lint`, `test`, `build`).
2. If the PR touches auth, database/RLS, API routes, webhooks, payments, or secrets/client env vars, run `vibeguard-security-review` first.
3. Push the feature branch and open a Pull Request against `main` (via GitHub UI, `gh pr create`, or GitHub MCP tools if available):

   ```bash
   git push -u origin feat/<short-slug>
   ```

4. Merge via **Squash & Merge** on GitHub so `main` retains one clean Conventional Commit per PR.

## 4. Post-Merge Local Resync

After the PR is merged on GitHub, resync your local repository and safely delete the merged branch (`-d` prevents deleting unmerged work):

```bash
git checkout main
git pull origin main
git fetch --prune
git branch -d feat/<short-slug>
```
