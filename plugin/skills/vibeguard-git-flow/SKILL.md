---
name: vibeguard-git-flow
description: >-
  Use when creating a branch, committing changes, opening a Pull Request, or
  syncing main after merge. Enforces clean branch prefixes, Conventional Commits
  for release-please, Squash & Merge, and safe local resynchronization.
---

# VibeGuard Git Flow — Branches, Commits & Pull Requests

Keep the primary branch (`main` or `master`) clean, releasable, and protected. Never push unreviewed code directly to the primary branch when a remote `origin` is configured.

## 1. Branch Naming

Always create a short-lived branch from an up-to-date primary branch (`<primary-branch>`, e.g. `main` or `master`) before implementing a feature or fix:

| Prefix      | Usage                                      | Example                         |
| :---------- | :----------------------------------------- | :------------------------------ |
| `feat/`     | New feature or milestone                   | `feat/oauth-google-login`       |
| `fix/`      | Bug fix                                    | `fix/stripe-webhook-signature`  |
| `debug/`    | Temporary investigation or diagnostic work | `debug/ci-flaky-timeout`        |
| `refactor/` | Code restructuring without behavior change | `refactor/extract-auth-service` |
| `docs/`     | Documentation-only updates                 | `docs/update-architecture`      |
| `chore/`    | Tooling, dependencies, CI configuration    | `chore/upgrade-eslint`          |

**With remote `origin` configured:**

```bash
git checkout <primary-branch> && git pull origin <primary-branch>
git checkout -b feat/<short-slug>
```

**Local-only repository (no remote `origin`):**

```bash
git checkout <primary-branch>
git checkout -b feat/<short-slug>
```

## 2. Conventional Commits (`release-please`)

Write commit messages in English following **Conventional Commits** (`type: description` or `type(scope): description`) so `release-please` and `CHANGELOG.md` stay accurate. When **Lefthook** is configured, the `commit-msg` hook validates this format locally:

- `feat: ...` -> Minor version bump
- `fix: ...` -> Patch version bump
- `feat!: ...` or `BREAKING CHANGE:` -> Major version bump
- `refactor: ...`, `docs: ...`, `chore: ...`, `test: ...` -> No release bump unless combined with `feat`/`fix`

## 3. Pre-PR Verification & Merge

1. Run the project's full verification suite (`typecheck`, `lint`, `test`, `build`).
2. If the changes touch auth, database/RLS, API routes, webhooks, payments, or secrets/client env vars, run `vibeguard-security-review` first.
3. **If remote `origin` is configured:** push the feature branch and open a Pull Request against `<primary-branch>` (via GitHub UI, `gh pr create`, or GitHub MCP tools if available), then merge via **Squash & Merge** on GitHub so `<primary-branch>` retains one clean Conventional Commit per PR:

   ```bash
   git push -u origin feat/<short-slug>
   ```

4. **If local-only (no remote `origin`):** squash-merge locally into `<primary-branch>`:

   ```bash
   git checkout <primary-branch>
   git merge --squash feat/<short-slug>
   git commit -m "feat: <short summary>"
   ```

## 4. Post-Merge Local Resync

After the merge, resync your local repository and safely delete the merged branch (`-d` prevents deleting unmerged work):

**With remote `origin` configured (after GitHub PR merge):**

```bash
git checkout <primary-branch>
git pull origin <primary-branch>
git fetch --prune
git branch -d feat/<short-slug>
```

**Local-only repository (after local squash merge):**

```bash
git branch -d feat/<short-slug>
```
