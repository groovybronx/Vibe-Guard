import { execFile } from 'node:child_process';
import * as path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import {
  configureGithubRepoSecurity,
  createFetchGithubTransport,
  createGhCliTransport,
  type GithubApiTransport,
  type GithubRepoTarget,
  type GithubSecurityReport,
  parseGithubOwnerRepo,
  writeDependabotConfig,
} from '../../core/github/githubSecurity';
import { t } from '../../core/i18n';
import {
  buildGithubNoreplyEmail,
  type GithubCreationStrategy,
  isGithubEmailPrivacyError,
  isValidRepoSlug,
  normalizeRepoSlug,
  selectGithubCreationStrategy,
} from '../../core/setup/githubGuard';
import { writeGithubCiWorkflow } from '../../core/setup/githubWorkflow';
import { detectWorkspaceStacks } from '../../core/stacks/stackRegistry';
import { type IdeRuntimeContext, runInVibeGuardTerminal } from '../context';

const execFileAsync = promisify(execFile);

interface ResolvedGithubAuth {
  strategy: GithubCreationStrategy;
  transport: GithubApiTransport | null;
  ideSession?: vscode.AuthenticationSession;
}

interface GithubCreateRepoResponse {
  clone_url?: string;
  html_url?: string;
}

interface GithubUserResponse {
  id?: number | string;
  login?: string;
}

/**
 * Resolves GitHub authentication using `gh` CLI first, then VS Code's built-in GitHub session.
 */
async function resolveGithubAuth(workspaceRoot: string): Promise<ResolvedGithubAuth> {
  let ghAuthenticated = false;
  try {
    await execFileAsync('gh', ['auth', 'status'], { cwd: workspaceRoot, timeout: 10_000 });
    ghAuthenticated = true;
  } catch {
    ghAuthenticated = false;
  }

  let ideSession: vscode.AuthenticationSession | undefined;
  if (!ghAuthenticated) {
    try {
      ideSession = await vscode.authentication.getSession('github', ['repo'], {
        createIfNone: true,
      });
    } catch {
      ideSession = undefined;
    }
  }

  const strategy = selectGithubCreationStrategy(ghAuthenticated, Boolean(ideSession));
  if (strategy === 'gh-cli') {
    return {
      strategy,
      transport: createGhCliTransport(workspaceRoot),
    };
  }
  if (strategy === 'ide-api' && ideSession) {
    return {
      strategy,
      transport: createFetchGithubTransport(ideSession.accessToken),
      ideSession,
    };
  }
  return {
    strategy: 'none',
    transport: null,
  };
}

/**
 * Writes polyglot Dependabot config and applies native GitHub repository security settings.
 */
async function applyGithubSecurityAndDependabot(
  workspaceRoot: string,
  target: GithubRepoTarget,
  transport: GithubApiTransport,
  outputChannel: vscode.OutputChannel,
): Promise<GithubSecurityReport> {
  const detectedStacks = await detectWorkspaceStacks(workspaceRoot);
  await writeDependabotConfig(workspaceRoot, detectedStacks.all, false);

  const report = await configureGithubRepoSecurity(target, transport);
  for (const item of report.results) {
    outputChannel.appendLine(
      `GitHub Security [${target.owner}/${target.repo}] ${item.feature}: ${item.status} (${item.detail})`,
    );
  }
  return report;
}

/**
 * Attempts to recover from a GitHub GH007 private-email push rejection by
 * switching the local Git email to the user's GitHub noreply address,
 * re-authoring a single initial commit, and retrying the push.
 */
async function tryRecoverGh007Push(
  workspaceRoot: string,
  transport: GithubApiTransport,
): Promise<boolean> {
  let noreplyEmail: string | null = null;
  try {
    const userRes = await transport.request('GET', '/user');
    if (userRes.ok) {
      const parsed = JSON.parse(userRes.bodyText) as GithubUserResponse;
      if (
        (typeof parsed.id === 'number' || typeof parsed.id === 'string') &&
        typeof parsed.login === 'string' &&
        parsed.login.trim().length > 0
      ) {
        noreplyEmail = buildGithubNoreplyEmail(parsed.id, parsed.login);
      }
    }
  } catch {
    noreplyEmail = null;
  }

  let commitCount = 0;
  try {
    const { stdout } = await execFileAsync('git', ['rev-list', '--count', 'HEAD'], {
      cwd: workspaceRoot,
      timeout: 5_000,
    });
    commitCount = Number.parseInt(stdout.trim(), 10) || 0;
  } catch {
    commitCount = 0;
  }

  if (!noreplyEmail || commitCount !== 1) {
    void vscode.window.showWarningMessage(t('github.repo.emailPrivacyManual'));
    return false;
  }

  const fixBtn = t('github.repo.emailPrivacyFixBtn');
  const choice = await vscode.window.showWarningMessage(
    t('github.repo.emailPrivacyPrompt', { email: noreplyEmail }),
    { modal: true },
    fixBtn,
  );
  if (choice !== fixBtn) {
    return false;
  }

  await execFileAsync('git', ['config', 'user.email', noreplyEmail], {
    cwd: workspaceRoot,
    timeout: 5_000,
  });
  await execFileAsync('git', ['commit', '--amend', '--reset-author', '--no-edit'], {
    cwd: workspaceRoot,
    timeout: 10_000,
  });
  await execFileAsync('git', ['push', '-u', 'origin', 'HEAD'], {
    cwd: workspaceRoot,
    timeout: 30_000,
  });
  return true;
}

/**
 * Registers GitHub repository creation, native security configuration, and CI workflow commands.
 */
export function registerGithubCommands(ctx: IdeRuntimeContext): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand('vibeguard.initGithubRepo', async () => {
      try {
        const isRepo = await ctx.gitClient.isRepository();
        if (!isRepo) {
          void vscode.window.showWarningMessage(t('github.repo.needGit'));
          return;
        }
        const hasCommits = await ctx.gitClient.hasCommits();
        if (!hasCommits) {
          void vscode.window.showWarningMessage(t('github.repo.needCommit'));
          return;
        }
        if (await ctx.gitClient.hasRemoteOrigin()) {
          void vscode.window.showInformationMessage(t('github.repo.alreadyHasOrigin'));
          return;
        }

        const defaultSlug = normalizeRepoSlug(path.basename(ctx.workspaceRoot));
        const repoName = await vscode.window.showInputBox({
          prompt: t('github.repo.namePrompt'),
          value: defaultSlug,
          validateInput: (val) =>
            isValidRepoSlug(val.trim()) ? undefined : t('github.repo.nameInvalid'),
        });
        if (!repoName) {
          return;
        }
        const slug = repoName.trim();

        const visibilityPick = await vscode.window.showQuickPick(
          [
            {
              label: t('github.repo.visibilityPrivate'),
              description: t('github.repo.visibilityPrivateDesc'),
              isPrivate: true,
            },
            {
              label: t('github.repo.visibilityPublic'),
              description: t('github.repo.visibilityPublicDesc'),
              isPrivate: false,
            },
          ],
          { placeHolder: t('github.repo.visibilityPlaceholder') },
        );
        if (!visibilityPick) {
          return;
        }

        const visibilityLabel = visibilityPick.isPrivate
          ? t('github.repo.visibilityPrivate')
          : t('github.repo.visibilityPublic');
        const confirmBtn = t('github.repo.confirmNetworkButton');
        const confirmed = await vscode.window.showInformationMessage(
          t('github.repo.confirmNetwork', { visibility: visibilityLabel, name: slug }),
          { modal: true },
          confirmBtn,
        );
        if (confirmed !== confirmBtn) {
          return;
        }

        const auth = await resolveGithubAuth(ctx.workspaceRoot);
        if (auth.strategy === 'none' || !auth.transport) {
          const authBtn = 'gh auth login';
          const picked = await vscode.window.showErrorMessage(t('github.repo.noAuth'), authBtn);
          if (picked === authBtn) {
            runInVibeGuardTerminal(ctx.workspaceRoot, 'gh auth login');
          }
          return;
        }

        let repoUrl = '';
        if (auth.strategy === 'gh-cli') {
          const visibilityFlag = visibilityPick.isPrivate ? '--private' : '--public';
          try {
            const { stdout } = await execFileAsync(
              'gh',
              ['repo', 'create', slug, visibilityFlag, '--source=.', '--remote=origin', '--push'],
              { cwd: ctx.workspaceRoot, timeout: 30_000 },
            );
            const urlMatch = /https:\/\/github\.com\/[^\s]+/.exec(stdout);
            repoUrl = urlMatch ? urlMatch[0] : `https://github.com/${slug}`;
          } catch (createErr) {
            const errMsg = createErr instanceof Error ? createErr.message : String(createErr);
            if (!isGithubEmailPrivacyError(errMsg)) {
              throw createErr;
            }
            const recovered = await tryRecoverGh007Push(ctx.workspaceRoot, auth.transport);
            if (!recovered) {
              return;
            }
            repoUrl = (await ctx.gitClient.getRemoteOriginUrl()) ?? `https://github.com/${slug}`;
          }
        } else if (auth.ideSession) {
          const response = await fetch('https://api.github.com/user/repos', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${auth.ideSession.accessToken}`,
              Accept: 'application/vnd.github+json',
              'Content-Type': 'application/json',
              'User-Agent': 'VibeGuard-Extension',
            },
            body: JSON.stringify({
              name: slug,
              private: visibilityPick.isPrivate,
            }),
          });

          if (!response.ok) {
            const errBody = await response.text();
            throw new Error(`GitHub API ${response.status}: ${errBody}`);
          }

          const payload = (await response.json()) as GithubCreateRepoResponse;
          if (!payload.clone_url) {
            throw new Error('Missing clone_url in GitHub API response.');
          }
          const pushRes = await ctx.gitClient.addRemoteAndPush(payload.clone_url, 'main');
          if (!pushRes.ok) {
            const pushErr = pushRes.stderr || pushRes.errorMessage || 'git push failed';
            if (!isGithubEmailPrivacyError(pushErr)) {
              throw new Error(pushErr);
            }
            const recovered = await tryRecoverGh007Push(ctx.workspaceRoot, auth.transport);
            if (!recovered) {
              return;
            }
          }
          repoUrl = payload.html_url ?? payload.clone_url;
        }

        // Automatically configure native GitHub security + Dependabot after repo creation
        const remoteUrl = (await ctx.gitClient.getRemoteOriginUrl()) ?? repoUrl;
        const target = parseGithubOwnerRepo(remoteUrl);
        if (target) {
          await applyGithubSecurityAndDependabot(
            ctx.workspaceRoot,
            target,
            auth.transport,
            ctx.outputChannel,
          );
        }

        ctx.refreshCockpitViews();
        const openBtn = t('github.repo.openUrl');
        const action = await vscode.window.showInformationMessage(
          t('github.repo.created', { url: repoUrl }),
          openBtn,
        );
        if (action === openBtn && repoUrl.startsWith('https://')) {
          await vscode.env.openExternal(vscode.Uri.parse(repoUrl));
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.outputChannel.appendLine(`VibeGuard initGithubRepo error: ${message}`);
        void vscode.window.showErrorMessage(t('github.repo.failed', { error: message }));
      }
    }),

    vscode.commands.registerCommand('vibeguard.configureGithubSecurity', async () => {
      try {
        const isRepo = await ctx.gitClient.isRepository();
        const remoteUrl = isRepo ? await ctx.gitClient.getRemoteOriginUrl() : null;
        const target = remoteUrl ? parseGithubOwnerRepo(remoteUrl) : null;
        if (!isRepo || !target) {
          void vscode.window.showWarningMessage(t('github.security.needGitRemote'));
          return;
        }

        const auth = await resolveGithubAuth(ctx.workspaceRoot);
        if (!auth.transport) {
          const authBtn = 'gh auth login';
          const picked = await vscode.window.showErrorMessage(t('github.security.noAuth'), authBtn);
          if (picked === authBtn) {
            runInVibeGuardTerminal(ctx.workspaceRoot, 'gh auth login');
          }
          return;
        }

        const report = await applyGithubSecurityAndDependabot(
          ctx.workspaceRoot,
          target,
          auth.transport,
          ctx.outputChannel,
        );

        ctx.refreshCockpitViews();
        const enabledCount = report.results.filter(
          (r) => r.status === 'enabled' || r.status === 'already-enabled',
        ).length;
        const skippedCount = report.results.filter((r) => r.status === 'skipped-plan-limit').length;
        const summaryMsg = t('github.security.summary', {
          repo: `${target.owner}/${target.repo}`,
          enabled: enabledCount,
          skipped: skippedCount,
        });
        const note = skippedCount > 0 ? t('github.security.privateFreeNote') : '';
        void vscode.window.showInformationMessage(`${summaryMsg}${note}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.outputChannel.appendLine(`VibeGuard configureGithubSecurity error: ${message}`);
        void vscode.window.showErrorMessage(t('github.security.failed', { error: message }));
      }
    }),

    vscode.commands.registerCommand('vibeguard.initGithubWorkflow', async () => {
      try {
        let result = await writeGithubCiWorkflow(ctx.workspaceRoot, false);
        if (result.alreadyExists) {
          const confirmBtn = t('github.workflow.overwriteButton');
          const choice = await vscode.window.showWarningMessage(
            t('github.workflow.overwriteConfirm'),
            { modal: true },
            confirmBtn,
          );
          if (choice !== confirmBtn) {
            return;
          }
          result = await writeGithubCiWorkflow(ctx.workspaceRoot, true);
        }

        if (result.noScriptsDetected) {
          void vscode.window.showInformationMessage(t('github.workflow.noScripts'));
          return;
        }
        if (!result.written) {
          return;
        }

        ctx.refreshCockpitViews();
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(result.filePath));
        await vscode.window.showTextDocument(doc);
        void vscode.window.showInformationMessage(
          t('github.workflow.created', {
            pm: result.packageManager,
            scripts: result.scripts.join(', '),
          }),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.outputChannel.appendLine(`VibeGuard initGithubWorkflow error: ${message}`);
        void vscode.window.showErrorMessage(t('github.workflow.failed', { error: message }));
      }
    }),
  ];
}
