export const enMessages = {
  'radar.secrets.publicEnv.risk':
    'Risk: A secret variable uses a public prefix (NEXT_PUBLIC_ or VITE_) exposed to the browser.',
  'radar.secrets.publicEnv.impact':
    'Impact: The secret is embedded into the public JavaScript bundle and visible to every visitor.',
  'radar.secrets.publicEnv.ruleDesc':
    'Secret exposed through a public frontend environment variable.',
  'radar.secrets.publicEnv.action':
    'Rename the variable without a public prefix and move the call to a server API route.',
  'radar.costLoops.missingDeps.risk':
    'Risk: This network or AI call inside useEffect has no dependency array.',
  'radar.costLoops.missingDeps.impact':
    'Impact: It runs on every React render and can trigger an infinite loop and spike your API bill.',
  'radar.costLoops.missingDeps.ruleDesc': 'Network call in useEffect without a dependency array.',
  'radar.costLoops.missingDeps.action': 'Add an explicit dependency array (e.g. `[]` or `[id]`).',
  'radar.costLoops.mutatedDep.risk':
    'Risk: This useEffect triggers a network call while mutating its own dependency (`{dep}`).',
  'radar.costLoops.mutatedDep.impact':
    'Impact: Every response re-triggers the effect in a continuous loop, causing uncontrolled API calls.',
  'radar.costLoops.mutatedDep.ruleDesc':
    "Mutation of dependency '{dep}' inside a useEffect containing a network call.",
  'radar.costLoops.mutatedDep.action':
    "Remove '{dep}' from dependencies or move the call outside this effect.",
  'diagnostics.severity.critical': 'Critical',
  'diagnostics.severity.warning': 'Warning',
  'statusBar.snapshot.text': '$(shield) Snapshot',
  'statusBar.snapshot.tooltip': 'VibeGuard: Create an isolated Git snapshot',
  'statusBar.rollback.text': '$(discard) Rollback',
  'statusBar.rollback.tooltip': 'VibeGuard: Restore a previous snapshot',
  'statusBar.init.text': '$(repo-create) VibeGuard: Init Git',
  'statusBar.init.tooltip':
    'No Git repository detected. Click to initialize Git and enable snapshots.',
  'statusBar.blast.critical': '$(flame) VibeGuard: CRITICAL ({files}f / -{deleted}l)',
  'statusBar.blast.warning': '$(warning) VibeGuard: {files}f / -{deleted}l',
  'statusBar.blast.safe': '$(shield) VibeGuard: OK ({files}f)',
  'statusBar.blast.tooltipLevel': 'Blast Radius: {level}',
  'statusBar.blast.tooltipFiles': 'Modified files: {files}',
  'statusBar.blast.tooltipLines': 'Lines: +{added} / -{deleted}',
  'statusBar.blast.tooltipSensitive': 'Sensitive files touched: {files}',
  'notify.sensitiveFile': 'VibeGuard: sensitive file modified ({files})',
  'notify.blastCritical':
    'VibeGuard: CRITICAL Blast Radius ({files} file(s), -{deleted} line(s)). Create a snapshot or rollback if unexpected.',
  'notify.action.createSnapshot': 'Create snapshot',
  'notify.action.rollback': 'Rollback',
  'notify.initGit.failed': 'VibeGuard: Git initialization failed ({error}).',
  'notify.initGit.success': 'VibeGuard: Git repository initialized on main{suffix}.',
  'notify.initGit.gitignoreSuffix': ' (secure .gitignore created)',
  'notify.snapshot.needGit': 'VibeGuard: initialize a Git repository first to create a snapshot.',
  'notify.snapshot.clean': 'VibeGuard: no tracked changes to snapshot.',
  'notify.snapshot.created': 'VibeGuard: snapshot created ({id}, {files} file(s)).',
  'notify.rollback.none': 'VibeGuard: no snapshot available.',
  'notify.rollback.pickPlaceholder': 'Select the VibeGuard snapshot to restore',
  'notify.rollback.confirmMessage':
    'Confirm rollback to snapshot {id}? A backup snapshot will be created before restoring.',
  'notify.rollback.confirmDetail': 'Affected files ({count}):\n• {list}{extra}',
  'notify.rollback.noTrackedFiles': 'No tracked files modified.',
  'notify.rollback.extraFiles': '\n… and {count} more file(s).',
  'notify.rollback.confirmButton': 'Restore snapshot',
  'notify.rollback.failed': 'VibeGuard: rollback failed ({error}).',
  'notify.rollback.success': 'VibeGuard: rolled back to {id}.',
  'snapshot.error.notRepo': 'The current workspace does not contain a Git repository.',
  'snapshot.error.rollbackFailed': 'Git rollback failed.',
  'notify.scan.progress': 'VibeGuard: Scanning workspace files...',
  'notify.scan.workspaceClean':
    'VibeGuard Radar: no alerts detected across {files} workspace file(s).',
  'notify.scan.workspaceFound':
    'VibeGuard Radar: {count} alert(s) detected across {files} workspace file(s).',
  'cockpit.section.radar': 'Radar Alerts',
  'cockpit.section.radar.summary': '{critical} critical · {warning} warn.',
  'cockpit.radar.clean': 'No active alerts',
  'cockpit.radar.cleanDesc': 'Save a file to scan',
  'cockpit.radar.fileDesc': '{count} alert(s)',
  'cockpit.radar.openLine': 'Open at alert line',
  'cockpit.preflight.autoBadge': 'Auto',
  'cockpit.preflight.checked': 'Checked',
  'cockpit.preflight.unchecked': 'To verify',
  'cockpit.preflight.toggleTooltip': 'Click to toggle',
  'preflight.auto.git.label': 'Git repository active',
  'preflight.auto.git.pass': 'Git repository active',
  'preflight.auto.git.fail': 'Initialize Git to enable snapshots and Blast Radius',
  'preflight.auto.gitignore.label': '.env in .gitignore',
  'preflight.auto.gitignore.pass': '.env files are excluded from Git tracking',
  'preflight.auto.gitignore.fail': 'Add .env* to .gitignore to prevent secret leaks',
  'preflight.auto.secrets.label': 'No Radar secrets',
  'preflight.auto.secrets.pass': 'No active critical key or secret leak',
  'preflight.auto.secrets.fail': '{count} critical secret(s) detected',
  'preflight.manual.envSeparated': 'Env vars split (dev/prod)',
  'preflight.manual.apiSpendLimits': 'API spending limits',
  'preflight.manual.emptyStateTests': 'Empty-state tests',
  'preflight.manual.dbBackupActive': 'Database backup',
  'cockpit.preflight.protectEnvAction': 'Protect .env (1 click)',
  'cockpit.preflight.protectEnvTooltip':
    'Click to add .env and .env.* to .gitignore automatically.',
  'notify.protectEnv.updated': 'VibeGuard: .gitignore updated ({entries} added).',
  'notify.protectEnv.alreadyProtected': 'VibeGuard: .env is already protected in .gitignore.',
  'notify.protectEnv.failed': 'VibeGuard: failed to update .gitignore ({error}).',
  'notify.debugConfig.overwriteConfirm':
    '.vscode/launch.json already exists. Replace it with a {stack} configuration?',
  'notify.debugConfig.overwriteButton': 'Replace launch.json',
  'notify.debugConfig.created':
    'VibeGuard: .vscode/launch.json created ({stack}). 1. Set a red breakpoint left of a line · 2. Press F5 · 3. Inspect variables.',
  'notify.debugConfig.startButton': 'Start Debug (F5)',
  'notify.debugConfig.failed': 'VibeGuard: failed to create launch.json ({error}).',
  'github.repo.needGit': 'VibeGuard: initialize a Git repository first.',
  'github.repo.needCommit': 'VibeGuard: create at least one commit before pushing to GitHub.',
  'github.repo.alreadyHasOrigin': 'VibeGuard: remote origin is already configured.',
  'github.repo.namePrompt': 'GitHub repository name',
  'github.repo.nameInvalid': 'Invalid repository name (letters, numbers, ., _, - only).',
  'github.repo.visibilityPlaceholder': 'Choose repository visibility',
  'github.repo.visibilityPrivate': 'Private (recommended)',
  'github.repo.visibilityPrivateDesc': 'Only you and your collaborators can see this repository',
  'github.repo.visibilityPublic': 'Public',
  'github.repo.visibilityPublicDesc':
    'Visible to everyone (runs pre-flight secret check before pushing)',
  'github.repo.confirmNetwork':
    'Create {visibility} GitHub repository "{name}" and push branch main?',
  'github.repo.confirmNetworkButton': 'Create & Push',
  'github.repo.noAuth':
    'VibeGuard: no GitHub authentication found. Run `gh auth login` or sign in to GitHub in your IDE.',
  'github.repo.created': 'VibeGuard: GitHub repository created and pushed ({url}).',
  'github.repo.openUrl': 'Open on GitHub',
  'github.repo.failed': 'VibeGuard: GitHub repository creation failed ({error}).',
  'github.repo.emailPrivacyPrompt':
    'GitHub blocked the push because your local Git email is private (GH007). Switch local Git user.email to "{email}", update the initial commit, and retry the push?',
  'github.repo.emailPrivacyFixBtn': 'Use Noreply & Retry Push',
  'github.repo.emailPrivacyManual':
    'VibeGuard: GitHub blocked the push because your commit email is private (GH007). Set a @users.noreply.github.com email in Git or review https://github.com/settings/emails, then push manually.',
  'github.workflow.noScripts':
    'VibeGuard: no CI scripts (typecheck, lint, test, build) found in package.json.',
  'github.workflow.overwriteConfirm':
    '.github/workflows/ci.yml already exists. Replace it with the detected scripts?',
  'github.workflow.overwriteButton': 'Replace ci.yml',
  'github.workflow.created': 'VibeGuard: .github/workflows/ci.yml created ({pm}: {scripts}).',
  'github.workflow.failed': 'VibeGuard: failed to generate CI workflow ({error}).',
  'agents.sync.confirmCreate':
    'Create AGENTS.md with detected project context and {count} learned rule(s)?',
  'agents.sync.confirmUpdate':
    'Update the VibeGuard section in AGENTS.md with {count} learned rule(s)? Manual rules will remain untouched.',
  'agents.sync.confirmButton': 'Sync AGENTS.md',
  'agents.sync.alreadyUpToDate': 'VibeGuard: AGENTS.md is already up to date.',
  'agents.sync.done': 'VibeGuard: AGENTS.md synchronized ({count} rule(s)).',
  'agents.sync.failed': 'VibeGuard: failed to sync AGENTS.md ({error}).',
  'agents.tracker.resetDone': 'VibeGuard: learned rule history has been reset.',
  'dashboard.blast.title': 'Blast Radius',
  'dashboard.blast.metrics': '{files} file(s) · +{added} / -{deleted}',
  'dashboard.blast.gitRequired': 'Initialize Git to track Blast Radius and snapshots',
  'dashboard.blast.sensitive': 'Sensitive',
  'dashboard.snapshot.label': 'Latest snapshot',
  'dashboard.group.git': 'Git Safety Net',
  'dashboard.btn.snapshot': 'Snapshot',
  'dashboard.btn.rollback': 'Rollback',
  'dashboard.section.setup': 'Setup Guard',
  'dashboard.prd.title': 'PRD Compass & Docs',
  'dashboard.prd.missing': 'No PRD',
  'dashboard.prd.next': 'Next',
  'doc.notFound': 'VibeGuard: {file} does not exist yet in this workspace.',
  'radar.view.badgeTooltip': '{count} Radar alert(s) detected',
  'preflight.auto.release.label': 'Changelog & Release',
  'preflight.auto.release.pass': 'release-please workflow and CHANGELOG.md detected',
  'preflight.auto.release.fail':
    'Configure Release & Changelog Guard to automate releases and CHANGELOG.md',
  'releaseGuard.needGitRemote':
    'VibeGuard: initialize Git and connect a GitHub remote first before configuring Release & Changelog Guard.',
  'releaseGuard.overwriteConfirm':
    'release-please configuration already exists. Overwrite workflow and config files? (Existing CHANGELOG.md is preserved)',
  'releaseGuard.overwriteButton': 'Overwrite config',
  'releaseGuard.created':
    'VibeGuard: Release & Changelog Guard configured ({type} v{version}). 1. Commit using feat:/fix: (guided by AGENTS.md) · 2. Push to main · 3. Merge the auto-created Release PR on GitHub.',
  'releaseGuard.openWorkflow': 'Open workflow',
  'releaseGuard.failed': 'VibeGuard: failed to configure Release & Changelog Guard ({error}).',
  'preflight.auto.lefthook.label': 'Git Hooks (Lefthook)',
  'preflight.auto.lefthook.pass': 'lefthook.yml detected for pre-commit and commit-msg guards',
  'preflight.auto.lefthook.fail':
    'Configure Lefthook + Gitleaks hooks to catch secrets before commit',
  'preflight.auto.dependabot.label': 'Dependabot Config',
  'preflight.auto.dependabot.pass': '.github/dependabot.yml detected',
  'preflight.auto.dependabot.fail': 'Configure GitHub Security & Dependabot for dependency updates',
  'quality.created': 'VibeGuard: Workspace quality baseline configured for {stacks} ({files}).',
  'quality.alreadyConfigured': 'VibeGuard: Workspace quality baseline is already up to date.',
  'quality.withWarnings': 'VibeGuard: Quality baseline applied with notices: {warnings}',
  'quality.failed': 'VibeGuard: failed to configure workspace quality ({error}).',
  'hooks.needGit': 'VibeGuard: initialize Git first before configuring Lefthook hooks.',
  'hooks.overwriteConfirm':
    'lefthook.yml already exists. Replace it with the detected stack rules?',
  'hooks.overwriteButton': 'Replace lefthook.yml',
  'hooks.installed': 'VibeGuard: lefthook.yml created and Git hooks installed ({stacks}).',
  'hooks.missingTools':
    'VibeGuard: lefthook.yml created. Missing optional CLI(s): {tools}. Hooks will skip them gracefully until installed.',
  'hooks.copyInstallCmd': 'Copy install command',
  'hooks.installCmdCopied': 'VibeGuard: install command copied to clipboard.',
  'hooks.failed': 'VibeGuard: failed to configure Git hooks ({error}).',
  'github.security.needGitRemote':
    'VibeGuard: connect a GitHub origin remote before configuring repository security.',
  'github.security.noAuth':
    'VibeGuard: no GitHub authentication found. Run `gh auth login` or sign in to GitHub in the IDE.',
  'github.security.summary':
    'VibeGuard: GitHub security configured for {repo} ({enabled} enabled, {skipped} skipped by plan).',
  'github.security.privateFreeNote':
    ' Private Free repos skip Push Protection / CodeQL / Rulesets; local Gitleaks + Lefthook compensate.',
  'github.security.failed': 'VibeGuard: GitHub security configuration failed ({error}).',
} as const;

export type MessageKey = keyof typeof enMessages;
export type Messages = Record<MessageKey, string>;
