# VibeGuard

**VibeGuard** is a 100% local safety net and static security/cost radar extension for Antigravity and VS Code, built for vibecoders, solo-builders, and fast-moving teams.

## Key Features

- **1-Click Git Init (`vibeguard.initGit`)**: Initializes a Git repository on `main`, generates a safe `.gitignore`, and creates an initial commit.
- **Isolated Git Snapshots & 1-Click Rollback**: Captures working-tree snapshots under `refs/vibeguard/snapshots/` without polluting `main`/`HEAD`, and restores them with a modal file-impact confirmation and automatic pre-rollback backup.
- **Blast Radius Gauge**: Real-time status bar indicator (green / yellow / red) tracking modified files, deleted lines, and sensitive paths (`.env*`, `**/auth/**`, `**/migrations/**`, `package.json`, schemas).
- **Local Security & Cost Radar**: Runs asynchronously on save/open (< 150 ms target, 0 LLM calls) to detect hardcoded API keys, `NEXT_PUBLIC_`/`VITE_` secret leaks, `useEffect` API cost loops, permissive CORS, unprotected mutative routes, and sensitive `console.log` calls.
- **Surgical Fix Prompt Quick Fix**: Generates a focused fix prompt citing only the affected file and line range and copies it to the clipboard in one click.
- **Cockpit Sidebar & Pre-flight Checklist**: Unified TreeView showing project status, grouped Radar alerts, and an interactive automatic + manual pre-flight checklist.
- **1-Click Setup Guard (`vibeguard.protectEnv`, `vibeguard.initDebugConfig`)**: Contextual Cockpit buttons (automatically hidden once configured) to add `.env` / `.env.*` to `.gitignore` and generate a stack-specific `.vscode/launch.json` with a 3-step F5 debug guide.
- **1-Click GitHub Guard (`vibeguard.initGithubRepo`, `vibeguard.initGithubWorkflow`)**: Contextual Cockpit actions to create a Private/Public GitHub repository (with blocking secret/env leak checks before any public push) and generate a `.github/workflows/ci.yml` tailored to your `package.json` scripts.
- **Surgical Debug Packager (`vibeguard.packageDebugPrompt`)**: Captures failed terminal commands via Shell Integration (or editor selection / quick input), strips ANSI codes, redacts secrets (`[REDACTED_BY_VIBEGUARD]`), attaches a bounded recent Git diff and active Radar alerts, and copies a structured 3-step debug prompt (_Hypothesis -> Root cause -> Minimal fix_) to the clipboard.
- **Living Architecture Map (`vibeguard.openArchitectureMap`)**: Interactive 100% local Webview rendering your workspace across 4 color-coded layers (**Frontend**, **Backend**, **Database**, **External APIs**) with dependency connections, layer filtering, and click-to-open file navigation.
- **Automatic `AGENTS.md` Sync (`vibeguard.syncAgentsMd`)**: Tracks recurring local Radar alerts, terminal command failures, and dependency cycles, and safely merges learned project rules into `AGENTS.md` inside `<!-- VIBEGUARD:START/END -->` markers without touching your manual rules.
- **EN / FR Localization (`vibeguard.language`)**: Automatic or manual switching (`auto`, `en`, `fr`) across the manifest, Cockpit, status bar, Radar diagnostics, and fix prompts.

## Privacy

All Git checks and static code analyses run **100% locally**. No source code, secret, or telemetry ever leaves your machine.
