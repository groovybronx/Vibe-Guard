import * as vscode from 'vscode';
import { t } from '../i18n';

/**
 * Provides the Quick Fix action to copy a surgical fix prompt
 * on any diagnostic emitted by VibeGuard.
 */
export class VibeGuardCodeActionProvider implements vscode.CodeActionProvider {
  public static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];

  public provideCodeActions(
    document: vscode.TextDocument,
    _range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext,
  ): vscode.CodeAction[] {
    const vibeGuardDiagnostics = context.diagnostics.filter(
      (diagnostic) => diagnostic.source === 'VibeGuard',
    );

    return vibeGuardDiagnostics.map((diagnostic) => {
      const title = t('codeAction.copyFixPrompt');
      const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
      action.diagnostics = [diagnostic];
      action.isPreferred = true;
      action.command = {
        command: 'vibeguard.copyFixPrompt',
        title,
        arguments: [document.uri, diagnostic],
      };
      return action;
    });
  }
}
