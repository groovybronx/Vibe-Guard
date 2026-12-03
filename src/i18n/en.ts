export const enMessages = {
  // Radar: Secrets
  'radar.secrets.openai.risk': 'Risk: An OpenAI API key is hardcoded in the source code.',
  'radar.secrets.openai.impact':
    'Impact: Anyone reading the repository or client bundle can abuse it at your expense.',
  'radar.secrets.openai.action': 'Move the key to a server-side environment variable.',

  'radar.secrets.stripe.risk': 'Risk: A live Stripe secret key is hardcoded in the file.',
  'radar.secrets.stripe.impact':
    'Impact: An attacker can issue refunds, read payments, or compromise your Stripe account.',
  'radar.secrets.stripe.action': 'Read the Stripe key from process.env on the server only.',

  'radar.secrets.anthropic.risk': 'Risk: An Anthropic API key is hardcoded in the file.',
  'radar.secrets.anthropic.impact':
    'Impact: Your API quota can be drained if this code is shared or deployed.',
  'radar.secrets.anthropic.action': 'Use process.env.ANTHROPIC_API_KEY on the server.',

  'radar.secrets.aws.risk': 'Risk: An AWS access key (AKIA...) is hardcoded in the code.',
  'radar.secrets.aws.impact':
    'Impact: Your cloud resources (S3, databases, billing) can be compromised within minutes.',
  'radar.secrets.aws.action': 'Use IAM roles or server-side environment variables.',

  'radar.secrets.privateKey.risk': 'Risk: A cryptographic private key is stored directly in code.',
  'radar.secrets.privateKey.impact':
    'Impact: Your server identity or authentication token signing is compromised.',
  'radar.secrets.privateKey.action': 'Store the private key in a secrets manager outside the repo.',

  'radar.secrets.publicEnv.risk':
    'Risk: A secret variable uses a public prefix (NEXT_PUBLIC_ or VITE_) exposed to the browser.',
  'radar.secrets.publicEnv.impact':
    'Impact: The secret is embedded into the public JavaScript bundle and visible to every visitor.',
  'radar.secrets.publicEnv.ruleDesc':
    'Secret exposed through a public frontend environment variable.',
  'radar.secrets.publicEnv.action':
    'Rename the variable without a public prefix and move the call to a server API route.',

  // Radar: Cost Loops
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

  // Radar: Security
  'radar.security.permissiveCors.risk':
    'Risk: CORS configuration allows all origins (`*`) with `credentials: true`.',
  'radar.security.permissiveCors.impact':
    'Impact: A malicious third-party site can make authenticated requests on behalf of your users.',
  'radar.security.permissiveCors.ruleDesc': 'Open CORS (*) combined with credentials: true.',
  'radar.security.permissiveCors.action':
    'Restrict `origin` to an explicit allowlist or `process.env.ALLOWED_ORIGIN`.',

  'radar.security.unprotectedRoute.risk':
    'Risk: The `{method}` route has no detected authentication middleware or check.',
  'radar.security.unprotectedRoute.impact':
    'Impact: Any anonymous visitor can modify or delete data on your server.',
  'radar.security.unprotectedRoute.ruleDesc':
    'Mutative {method} route without authentication verification.',
  'radar.security.unprotectedRoute.action':
    'Add an authentication middleware before the route handler.',

  'radar.security.sensitiveLog.risk':
    'Risk: A `console` call logs sensitive data (password, token, or request headers).',
  'radar.security.sensitiveLog.impact':
    'Impact: Secrets may leak into server logs or the browser console in production.',
  'radar.security.sensitiveLog.ruleDesc': 'Logging sensitive data in console.*.',
  'radar.security.sensitiveLog.action': 'Remove this log or redact sensitive fields before output.',

  // Prompt Builder
  'prompt.file': 'File: `{filePath}` ({lineRange})',
  'prompt.lineSingle': 'line {line}',
  'prompt.lineRange': 'lines {start}-{end}',
  'prompt.flaw': 'Detected issue ({ruleId}): {risk}',
  'prompt.snippetHeader': 'Relevant snippet:',
  'prompt.constraint':
    'Propose the minimal fix required without refactoring the rest of the file or modifying other features.',

  // Diagnostics & Code Actions
  'diagnostics.severity.critical': 'Critical',
  'diagnostics.severity.warning': 'Warning',
  'codeAction.copyFixPrompt': 'VibeGuard: Copy fix prompt',

  // Status Bar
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

  // Notifications & Modals
  'notify.sensitiveFile': 'VibeGuard: sensitive file modified ({files})',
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
  'notify.scan.noEditor': 'VibeGuard: open a file to run the Radar scan.',
  'notify.scan.clean': 'VibeGuard Radar: no alerts detected in this file.',
  'notify.scan.found': 'VibeGuard Radar: {count} alert(s) detected in this file.',
  'notify.copyPrompt.selectDiagnostic':
    'VibeGuard: select a VibeGuard diagnostic to copy its fix prompt.',
  'notify.copyPrompt.notFound': 'VibeGuard: unable to find details for this alert.',
  'notify.copyPrompt.copied': 'VibeGuard: fix prompt copied to clipboard.',

  // Cockpit & Pre-flight
  'cockpit.section.status': 'Project Status',
  'cockpit.section.status.gitActive': 'Git active',
  'cockpit.section.status.gitInactive': 'Git not initialized',
  'cockpit.section.radar': 'Radar Alerts',
  'cockpit.section.radar.summary': '{critical} critical · {warning} warn.',
  'cockpit.section.preflight': 'Pre-flight Checklist',
  'cockpit.action.initGit': 'Initialize Git repository',
  'cockpit.action.initGit.desc': '1 click (.gitignore + main)',
  'cockpit.action.initGit.tooltip':
    'Creates a secure .gitignore, initializes Git on main, and creates the initial commit.',
  'cockpit.blast.label': 'Blast Radius: {level}',
  'cockpit.blast.level.critical': 'CRITICAL',
  'cockpit.blast.level.warning': 'WARNING',
  'cockpit.blast.level.safe': 'OK',
  'cockpit.blast.desc': '{files} file(s) · +{added} / -{deleted}',
  'cockpit.blast.tooltipSensitive': 'Sensitive files: {files}',
  'cockpit.blast.tooltipClean': 'No sensitive files modified',
  'cockpit.sensitive.label': 'Sensitive files touched',
  'cockpit.snapshot.latest': 'Latest snapshot',
  'cockpit.snapshot.none': 'No snapshot yet',
  'cockpit.snapshot.noneTooltip': 'Create a snapshot to protect your work.',
  'cockpit.action.createSnapshot': 'Create snapshot',
  'cockpit.action.rollbackSnapshot': 'Rollback to snapshot',
  'cockpit.radar.clean': 'No active alerts',
  'cockpit.radar.cleanDesc': 'Save a file to scan',
  'cockpit.radar.fileDesc': '{count} alert(s)',
  'cockpit.radar.openLine': 'Open at alert line',
  'cockpit.preflight.autoBadge': 'Auto',
  'cockpit.preflight.checked': 'Checked',
  'cockpit.preflight.unchecked': 'To verify',
  'cockpit.preflight.toggleTooltip': 'Click to toggle',

  // Pre-flight items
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

  // Setup Guard (V1.2)
  'cockpit.action.initDebug': 'Configure F5 Debug (1 click)',
  'cockpit.action.initDebug.desc': 'Generates .vscode/launch.json',
  'cockpit.action.initDebug.tooltip':
    'Detects your stack and creates a ready-to-use .vscode/launch.json debug configuration.',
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

  // GitHub Guard (V1.3)
  'cockpit.action.initGithubRepo': 'Connect / Create GitHub repo (1 click)',
  'cockpit.action.initGithubRepo.desc': 'Private / Public + secret guard',
  'cockpit.action.initGithubRepo.tooltip':
    'Creates a GitHub repository, verifies public-push safety, and pushes main.',
  'cockpit.action.initGithubWorkflow': 'Generate GitHub Actions CI (1 click)',
  'cockpit.action.initGithubWorkflow.desc': 'Generates .github/workflows/ci.yml',
  'cockpit.action.initGithubWorkflow.tooltip':
    'Generates a CI workflow matching the scripts detected in package.json.',
  'github.safety.envNotIgnored': '.env is not excluded in .gitignore.',
  'github.safety.criticalSecrets': '{count} critical secret(s) detected by VibeGuard Radar.',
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
  'github.repo.publicBlocked':
    'VibeGuard blocked public GitHub creation/push to prevent secret leaks:',
  'github.repo.confirmNetwork':
    'Create {visibility} GitHub repository "{name}" and push branch main?',
  'github.repo.confirmNetworkButton': 'Create & Push',
  'github.repo.noAuth':
    'VibeGuard: no GitHub authentication found. Run `gh auth login` or sign in to GitHub in your IDE.',
  'github.repo.created': 'VibeGuard: GitHub repository created and pushed ({url}).',
  'github.repo.openUrl': 'Open on GitHub',
  'github.repo.failed': 'VibeGuard: GitHub repository creation failed ({error}).',
  'github.workflow.noScripts':
    'VibeGuard: no CI scripts (typecheck, lint, test, build) found in package.json.',
  'github.workflow.overwriteConfirm':
    '.github/workflows/ci.yml already exists. Replace it with the detected scripts?',
  'github.workflow.overwriteButton': 'Replace ci.yml',
  'github.workflow.created': 'VibeGuard: .github/workflows/ci.yml created ({pm}: {scripts}).',
  'github.workflow.failed': 'VibeGuard: failed to generate CI workflow ({error}).',

  // Surgical Debug Packager (V2.0)
  'debugPrompt.header': 'Surgical Debug Context (generated locally by VibeGuard):',
  'debugPrompt.commandLine': 'Failed command: `{command}` (exit code {exitCode})',
  'debugPrompt.errorHeader': 'Cleaned & redacted error output:',
  'debugPrompt.modifiedFilesHeader': 'Modified files:',
  'debugPrompt.diffHeader': 'Recent Git diff excerpt:',
  'debugPrompt.radarHeader': 'Active VibeGuard Radar alerts on touched files:',
  'debugPrompt.omittedLines': '... ({count} line(s) omitted) ...',
  'debugPrompt.constraint':
    'Respond strictly in 3 steps: 1. Hypothesis -> 2. Root cause -> 3. Minimal fix. Do not refactor the rest of the file or modify other features.',
  'cockpit.action.packageDebug': 'Package last terminal error',
  'cockpit.action.packageDebug.desc': '{command} (exit {exitCode})',
  'cockpit.action.packageDebug.tooltip':
    'Builds a redacted, structured debug prompt from the last failed terminal command and recent Git diff.',
  'notify.debugPackager.inputPrompt': 'Paste the error message or stack trace to package',
  'notify.debugPackager.inputPlaceholder': 'e.g. TypeError: Cannot read properties of undefined...',
  'notify.debugPackager.copied':
    'VibeGuard: surgical debug prompt copied to clipboard (secrets redacted).',
  'notify.debugPackager.previewButton': 'Preview prompt',

  // Living Architecture Map (V2.1)
  'cockpit.action.openArchitectureMap': 'Open Architecture Map',
  'cockpit.action.openArchitectureMap.desc': 'Frontend · Backend · DB · APIs',
  'cockpit.action.openArchitectureMap.tooltip':
    'Opens an interactive 100% local map of your project layers and dependencies.',
  'arch.title': 'VibeGuard — Architecture Map',
  'arch.subtitle': '{files} file(s) · {modules} module(s) · {edges} link(s) · {cycles} cycle(s)',
  'arch.refresh': 'Refresh',
  'arch.view.modules': 'Modules',
  'arch.view.focus': 'Focus',
  'arch.view.file': 'File',
  'arch.focus.depth': 'Depth',
  'arch.focus.followActive': 'Follow active file',
  'arch.focus.selectPrompt':
    'Select a file (or open one in the editor) to inspect its neighborhood.',
  'arch.module.drilldownBack': '← All modules',
  'arch.module.filesTitle': 'Module: {module} ({count} file(s))',
  'arch.cycle.badge': 'Cycle',
  'arch.role.test': 'Tests',
  'arch.role.tooling': 'Tooling',
  'arch.role.library': 'Library',
  'arch.filter.edges': 'Edges',
  'arch.filter.layers': 'Roles',
  'arch.filter.outgoing': 'Outgoing',
  'arch.filter.incoming': 'Incoming',
  'arch.filter.cycle': 'Cycle',
  'arch.file.exports': 'Exports ({count})',
  'arch.file.uses': 'Uses ({count})',
  'arch.file.importedBy': 'Imported by ({count})',
  'arch.file.noExports': 'No exported symbols detected.',
  'arch.badge.radar': 'Radar',
  'arch.badge.modified': 'Modified',
  'arch.openInTab': 'Open in tab',
  'arch.legend.toggle': 'Legend',
  'arch.legend.nodesTitle': 'Layers & Roles',
  'arch.legend.edgesTitle': 'Connections',
  'arch.legend.testTooling': 'Test / Tooling',
  'arch.legend.symbolsTitle': 'Exported Symbols',
  'arch.symbol.function': 'Function / Default',
  'arch.symbol.class': 'Class',
  'arch.symbol.interface': 'Interface',
  'arch.symbol.type': 'Type',
  'arch.symbol.variable': 'Variable / Const',
  'arch.filter.all': 'All layers',
  'arch.layer.frontend': 'Frontend',
  'arch.layer.backend': 'Backend',
  'arch.layer.database': 'Database',
  'arch.layer.external': 'External APIs',
  'arch.emptyLayer': 'No components detected',
  'arch.emptyWorkspace': 'No architectural components detected in this workspace yet.',
  'arch.truncatedNotice': 'Scan capped at the first {files} files for performance.',
  'arch.node.openTooltip': 'Click to inspect · Double-click to open {filePath}',
  'arch.node.serviceTooltip': 'External service ({detail})',
  'arch.view.groupByFolder': 'Group by folder',
  'arch.view.flatFiles': 'Flat files',
  'arch.search.placeholder': 'Filter files...',
  'arch.zoom.fit': 'Fit',
  'arch.zoom.resetTooltip': 'Reset zoom to 100%',
  'arch.legend.ui': 'UI / Components',
  'arch.legend.logic': 'Logic / Services',
  'arch.legend.markup': 'Markup / Styles',
  'arch.legend.backend': 'Backend / API',
  'arch.legend.database': 'Database / Schema',
  'arch.legend.external': 'External APIs',
  'arch.legend.edgeLocal': 'Local import',
  'arch.legend.edgeCross': 'Cross-layer call',
  'arch.legend.edgeExternal': 'External API / SDK',
  'arch.badge.outgoing': 'Imports',
  'arch.badge.incoming': 'Used by',
  'arch.inspector.empty': 'Click a node to inspect its details and connections.',
  'arch.inspector.layer': 'Layer',
  'arch.inspector.path': 'Path',
  'arch.inspector.openFile': 'Open in editor',
  'arch.inspector.outgoing': 'Imports / Calls ({count})',
  'arch.inspector.incoming': 'Used by ({count})',
  'arch.inspector.none': 'None',
  'arch.folder.filesCount': '{count} file(s)',

  // AGENTS.md Sync (V2)
  'cockpit.action.syncAgents': 'Sync AGENTS.md',
  'cockpit.action.syncAgents.missing': 'Create AGENTS.md with project rules',
  'cockpit.action.syncAgents.pending': '{count} new rule(s) ready',
  'cockpit.action.syncAgents.tooltip':
    'Updates the VibeGuard managed section in AGENTS.md from recurring errors without touching manual rules.',
  'agents.sync.confirmCreate':
    'Create AGENTS.md with detected project context and {count} learned rule(s)?',
  'agents.sync.confirmUpdate':
    'Update the VibeGuard section in AGENTS.md with {count} learned rule(s)? Manual rules will remain untouched.',
  'agents.sync.confirmButton': 'Sync AGENTS.md',
  'agents.sync.alreadyUpToDate': 'VibeGuard: AGENTS.md is already up to date.',
  'agents.sync.done': 'VibeGuard: AGENTS.md synchronized ({count} rule(s)).',
  'agents.sync.failed': 'VibeGuard: failed to sync AGENTS.md ({error}).',
  'agents.tracker.resetDone': 'VibeGuard: learned rule history has been reset.',

  // Modular Cockpit Dashboard (V2.2 / v0.8.0)
  'dashboard.blast.title': 'Blast Radius',
  'dashboard.blast.metrics': '{files} file(s) · +{added} / -{deleted}',
  'dashboard.blast.gitRequired': 'Initialize Git to track Blast Radius and snapshots',
  'dashboard.blast.sensitive': 'Sensitive',
  'dashboard.snapshot.label': 'Latest snapshot',
  'dashboard.group.git': 'Git Safety Net',
  'dashboard.group.tools': 'Tools',
  'dashboard.btn.snapshot': 'Snapshot',
  'dashboard.btn.rollback': 'Rollback',
  'dashboard.btn.architecture': 'Architecture Map',
  'dashboard.btn.debug': 'Surgical Debug',
  'dashboard.section.setup': 'Setup Guard',
  'radar.view.badgeTooltip': '{count} Radar alert(s) detected',

  // Release & Changelog Guard (V2.4 / v0.9.0)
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
} as const;

export type MessageKey = keyof typeof enMessages;
export type Messages = Record<MessageKey, string>;
