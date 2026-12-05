import { readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  buildManagedSection,
  buildPolyglotProjectContext,
  hasSyncChanges,
  mergeAgentsMarkdown,
  VIBEGUARD_START_MARKER,
} from '../../core/agents/agentsSync';
import {
  createInitialTrackerState,
  deriveRecommendedRules,
  markRulesSynced,
} from '../../core/agents/ruleTracker';
import { readFileIfExists } from '../../core/fs/fsHelpers';
import { getLocale, t } from '../../core/i18n';
import { analyzeDocument, collectWorkspaceRadarFiles } from '../../core/radar/analyzer';
import { detectWorkspaceStacks } from '../../core/stacks/stackRegistry';
import type { IdeRuntimeContext } from '../context';

/**
 * Registers Radar workspace scan and AGENTS.md synchronization/tracker reset commands.
 */
export function registerRadarAgentsCommands(ctx: IdeRuntimeContext): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand('vibeguard.scanWorkspace', async () => {
      const result = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: t('notify.scan.progress'),
          cancellable: false,
        },
        async () => {
          const relFiles = await collectWorkspaceRadarFiles(ctx.workspaceRoot);
          const openDocsByPath = new Map<string, vscode.TextDocument>();
          for (const doc of vscode.workspace.textDocuments) {
            if (doc.uri.scheme === 'file') {
              openDocsByPath.set(path.normalize(doc.uri.fsPath), doc);
            }
          }

          const scannedKeys = new Set<string>();
          let totalFindings = 0;

          for (const relPath of relFiles) {
            const fullPath = path.normalize(path.join(ctx.workspaceRoot, relPath));
            const fileUri = vscode.Uri.file(fullPath);
            scannedKeys.add(fileUri.toString());

            try {
              const openDoc = openDocsByPath.get(fullPath);
              const content = openDoc ? openDoc.getText() : await readFile(fullPath, 'utf8');
              const findings = await analyzeDocument(relPath, content, undefined, {
                onRuleError: ({ filePath, error }) => {
                  ctx.outputChannel.appendLine(
                    `VibeGuard radar rule error (${filePath}): ${error.message}`,
                  );
                },
              });
              ctx.diagnosticsController.updateDiagnostics(fileUri, findings);
              totalFindings += findings.length;
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              ctx.outputChannel.appendLine(
                `VibeGuard workspace scan error (${relPath}): ${message}`,
              );
            }
          }

          // Clear stale diagnostics for deleted or newly-ignored files
          for (const entry of ctx.diagnosticsController.getAllEntries()) {
            if (!scannedKeys.has(entry.uri.toString())) {
              ctx.diagnosticsController.updateDiagnostics(entry.uri, []);
            }
          }

          return { totalFindings, fileCount: relFiles.length };
        },
      );

      void vscode.window.showInformationMessage(
        result.totalFindings === 0
          ? t('notify.scan.workspaceClean', { files: result.fileCount })
          : t('notify.scan.workspaceFound', {
              count: result.totalFindings,
              files: result.fileCount,
            }),
      );
    }),

    vscode.commands.registerCommand('vibeguard.syncAgentsMd', async () => {
      try {
        const agentsPath = path.join(ctx.workspaceRoot, 'AGENTS.md');
        const pkgPath = path.join(ctx.workspaceRoot, 'package.json');

        const [existingContent, pkgContent, stacks] = await Promise.all([
          readFileIfExists(agentsPath),
          readFileIfExists(pkgPath),
          detectWorkspaceStacks(ctx.workspaceRoot),
        ]);

        const locale: 'en' | 'fr' = getLocale() === 'fr' ? 'fr' : 'en';
        const projectContext = buildPolyglotProjectContext(
          stacks,
          pkgContent,
          path.basename(ctx.workspaceRoot),
        );
        if (projectContext.parseError) {
          ctx.outputChannel.appendLine(
            `VibeGuard AGENTS.md sync notice: package.json parse error (${projectContext.parseError})`,
          );
        }

        const currentTracker = ctx.getTrackerState();
        const rules = deriveRecommendedRules(currentTracker, locale);
        const managedSection = buildManagedSection(rules, locale, projectContext);
        const nextContent = mergeAgentsMarkdown(existingContent, managedSection, projectContext);

        if (!hasSyncChanges(existingContent, nextContent)) {
          void vscode.window.showInformationMessage(t('agents.sync.alreadyUpToDate'));
          return;
        }

        const confirmMessage =
          existingContent === null
            ? t('agents.sync.confirmCreate', { count: rules.length })
            : t('agents.sync.confirmUpdate', { count: rules.length });
        const confirmBtn = t('agents.sync.confirmButton');
        const choice = await vscode.window.showInformationMessage(
          confirmMessage,
          { modal: true },
          confirmBtn,
        );
        if (choice !== confirmBtn) {
          return;
        }

        await writeFile(agentsPath, nextContent, 'utf8');
        await ctx.persistTrackerState(markRulesSynced(currentTracker, rules));
        ctx.refreshCockpitViews();

        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(agentsPath));
        const editor = await vscode.window.showTextDocument(doc, { preview: false });
        const markerLine = nextContent
          .split(/\r?\n/)
          .findIndex((line) => line.includes(VIBEGUARD_START_MARKER));
        if (markerLine >= 0) {
          const range = new vscode.Range(markerLine, 0, markerLine, 0);
          editor.selection = new vscode.Selection(range.start, range.start);
          editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
        }

        void vscode.window.showInformationMessage(t('agents.sync.done', { count: rules.length }));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.outputChannel.appendLine(`VibeGuard AGENTS.md sync error: ${message}`);
        void vscode.window.showErrorMessage(t('agents.sync.failed', { error: message }));
      }
    }),

    vscode.commands.registerCommand('vibeguard.resetAgentsTracker', async () => {
      ctx.clearSavedRadarSignatures();
      await ctx.persistTrackerState(createInitialTrackerState());
      ctx.refreshCockpitViews();
      void vscode.window.showInformationMessage(t('agents.tracker.resetDone'));
    }),
  ];
}
