import { access } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  executeApplyQuality,
  executeProtectEnv,
  executeSetupLefthook,
  executeSetupRelease,
  inspectWorkspaceReleaseSetup,
} from '../../core/cockpit/cockpitService';
import type { TrackedDocFileName } from '../../core/docs/docHealth';
import { getLocale, t } from '../../core/i18n';
import {
  detectWorkspaceStack,
  hasLaunchConfig,
  writeLaunchConfig,
} from '../../core/setup/debugConfig';
import { detectExternalTools } from '../../core/setup/hooksGuard';
import { type IdeRuntimeContext, runInVibeGuardTerminal } from '../context';

const ALLOWED_DOCS = new Set<TrackedDocFileName>([
  'PRD.md',
  'ARCHITECTURE.md',
  'README.md',
  'AGENTS.md',
]);

/**
 * Registers Setup Guard, Workspace Quality, Hooks, Debug, Release, CLI install, and Cockpit navigation commands.
 */
export function registerSetupCommands(ctx: IdeRuntimeContext): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand('vibeguard.refreshCockpit', async () => {
      await ctx.refreshBlastRadius();
      ctx.refreshCockpitViews();
    }),

    vscode.commands.registerCommand('vibeguard.openSettings', async () => {
      await vscode.commands.executeCommand('workbench.action.openSettings', 'vibeguard.');
    }),

    vscode.commands.registerCommand('vibeguard.openDoc', async (docName?: string) => {
      const targetName =
        docName && ALLOWED_DOCS.has(docName as TrackedDocFileName) ? docName : 'PRD.md';
      const targetPath = path.join(ctx.workspaceRoot, targetName);
      try {
        await access(targetPath);
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(targetPath));
        await vscode.window.showTextDocument(doc, { preview: false });
      } catch {
        void vscode.window.showInformationMessage(t('doc.notFound', { file: targetName }));
      }
    }),

    vscode.commands.registerCommand('vibeguard.installCliTool', async (toolName?: string) => {
      if (toolName !== 'lefthook' && toolName !== 'gitleaks' && toolName !== 'gh') {
        return;
      }
      const tools = await detectExternalTools();
      const command = tools.installCommands[toolName];
      if (command.startsWith('https://')) {
        await vscode.env.openExternal(vscode.Uri.parse(command));
        return;
      }
      runInVibeGuardTerminal(ctx.workspaceRoot, command);
    }),

    vscode.commands.registerCommand('vibeguard.protectEnv', async () => {
      try {
        const result = await executeProtectEnv(ctx.workspaceRoot);
        ctx.refreshCockpitViews();
        if (!result.changed) {
          void vscode.window.showInformationMessage(t('notify.protectEnv.alreadyProtected'));
          return;
        }
        void vscode.window.showInformationMessage(
          t('notify.protectEnv.updated', { entries: result.addedEntries.join(', ') }),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.outputChannel.appendLine(`VibeGuard protectEnv error: ${message}`);
        void vscode.window.showErrorMessage(t('notify.protectEnv.failed', { error: message }));
      }
    }),

    vscode.commands.registerCommand('vibeguard.initDebugConfig', async () => {
      try {
        const stack = await detectWorkspaceStack(ctx.workspaceRoot);
        const exists = await hasLaunchConfig(ctx.workspaceRoot);
        let overwrite = false;

        if (exists) {
          const confirmBtn = t('notify.debugConfig.overwriteButton');
          const choice = await vscode.window.showWarningMessage(
            t('notify.debugConfig.overwriteConfirm', { stack }),
            { modal: true },
            confirmBtn,
          );
          if (choice !== confirmBtn) {
            return;
          }
          overwrite = true;
        }

        const result = await writeLaunchConfig(ctx.workspaceRoot, stack, overwrite);
        if (!result.written) {
          return;
        }

        ctx.refreshCockpitViews();
        const startBtn = t('notify.debugConfig.startButton');
        const action = await vscode.window.showInformationMessage(
          t('notify.debugConfig.created', { stack }),
          startBtn,
        );
        if (action === startBtn) {
          await vscode.commands.executeCommand('workbench.action.debug.start');
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.outputChannel.appendLine(`VibeGuard debugConfig error: ${message}`);
        void vscode.window.showErrorMessage(t('notify.debugConfig.failed', { error: message }));
      }
    }),

    vscode.commands.registerCommand('vibeguard.initWorkspaceQuality', async () => {
      try {
        const { stacks, quality } = await executeApplyQuality(ctx.workspaceRoot);
        for (const warning of quality.warnings) {
          ctx.outputChannel.appendLine(`VibeGuard quality notice: ${warning}`);
        }
        ctx.refreshCockpitViews();
        ctx.scheduleBlastRefresh();

        if (quality.touchedFiles.length === 0 && quality.warnings.length === 0) {
          void vscode.window.showInformationMessage(t('quality.alreadyConfigured'));
          return;
        }

        const stackNames = stacks.map((s) => s.displayName).join(', ');
        if (quality.warnings.length > 0) {
          void vscode.window.showWarningMessage(
            t('quality.withWarnings', { warnings: quality.warnings.join(' · ') }),
          );
        } else {
          void vscode.window.showInformationMessage(
            t('quality.created', {
              stacks: stackNames,
              files: quality.touchedFiles.join(', '),
            }),
          );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.outputChannel.appendLine(`VibeGuard quality error: ${message}`);
        void vscode.window.showErrorMessage(t('quality.failed', { error: message }));
      }
    }),

    vscode.commands.registerCommand('vibeguard.initLefthook', async () => {
      try {
        let setupRes = await executeSetupLefthook(ctx.workspaceRoot, { overwrite: false });
        if (!setupRes.isGitRepo) {
          void vscode.window.showWarningMessage(t('hooks.needGit'));
          return;
        }

        if (setupRes.writeResult?.alreadyExists) {
          const confirmBtn = t('hooks.overwriteButton');
          const choice = await vscode.window.showWarningMessage(
            t('hooks.overwriteConfirm'),
            { modal: true },
            confirmBtn,
          );
          if (choice !== confirmBtn) {
            return;
          }
          setupRes = await executeSetupLefthook(ctx.workspaceRoot, { overwrite: true });
        }

        if (!setupRes.writeResult?.written) {
          return;
        }

        if (setupRes.installWarning) {
          ctx.outputChannel.appendLine(`Lefthook install warning: ${setupRes.installWarning}`);
        }

        ctx.refreshCockpitViews();
        const missing: string[] = [];
        const installCmds: string[] = [];
        if (!setupRes.tools.lefthook) {
          missing.push('lefthook');
          installCmds.push(setupRes.tools.installCommands.lefthook);
        }
        if (!setupRes.tools.gitleaks) {
          missing.push('gitleaks');
          installCmds.push(setupRes.tools.installCommands.gitleaks);
        }

        if (missing.length > 0) {
          const terminalBtn =
            getLocale() === 'fr' ? 'Installer dans le terminal' : 'Install in terminal';
          const copyBtn = t('hooks.copyInstallCmd');
          const picked = await vscode.window.showWarningMessage(
            t('hooks.missingTools', { tools: missing.join(', ') }),
            terminalBtn,
            copyBtn,
          );
          if (picked === terminalBtn) {
            const runnable = installCmds.filter((cmd) => !cmd.startsWith('https://'));
            if (runnable.length > 0) {
              runInVibeGuardTerminal(ctx.workspaceRoot, runnable.join(' && '));
            } else if (installCmds[0]) {
              await vscode.env.openExternal(vscode.Uri.parse(installCmds[0]));
            }
          } else if (picked === copyBtn) {
            await vscode.env.clipboard.writeText(installCmds.join(' && '));
            void vscode.window.showInformationMessage(t('hooks.installCmdCopied'));
          }
        } else {
          void vscode.window.showInformationMessage(
            t('hooks.installed', {
              stacks: setupRes.stacks.map((s) => s.displayName).join(', '),
            }),
          );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.outputChannel.appendLine(`VibeGuard lefthook error: ${message}`);
        void vscode.window.showErrorMessage(t('hooks.failed', { error: message }));
      }
    }),

    vscode.commands.registerCommand('vibeguard.initReleaseGuard', async () => {
      try {
        const isRepo = await ctx.gitClient.isRepository();
        const hasRemote = isRepo ? await ctx.gitClient.hasRemoteOrigin() : false;
        if (!isRepo || !hasRemote) {
          void vscode.window.showWarningMessage(t('releaseGuard.needGitRemote'));
          return;
        }

        const status = await inspectWorkspaceReleaseSetup(ctx.workspaceRoot);
        if (status.hasWorkflowOrConfig) {
          const overwriteBtn = t('releaseGuard.overwriteButton');
          const choice = await vscode.window.showWarningMessage(
            t('releaseGuard.overwriteConfirm'),
            { modal: true },
            overwriteBtn,
          );
          if (choice !== overwriteBtn) {
            return;
          }
        }

        const result = await executeSetupRelease(ctx.workspaceRoot);
        ctx.refreshCockpitViews();

        const targetToOpen = result.createdChangelog ? result.changelogPath : result.workflowPath;
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(targetToOpen));
        await vscode.window.showTextDocument(doc, { preview: false });

        const openWorkflowBtn = t('releaseGuard.openWorkflow');
        const action = await vscode.window.showInformationMessage(
          t('releaseGuard.created', {
            type: result.profile.releaseType,
            version: result.profile.version,
          }),
          openWorkflowBtn,
        );
        if (action === openWorkflowBtn) {
          const wfDoc = await vscode.workspace.openTextDocument(
            vscode.Uri.file(result.workflowPath),
          );
          await vscode.window.showTextDocument(wfDoc, { preview: false });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.outputChannel.appendLine(`VibeGuard release guard error: ${message}`);
        void vscode.window.showErrorMessage(t('releaseGuard.failed', { error: message }));
      }
    }),
  ];
}
