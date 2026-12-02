import * as vscode from 'vscode';

/**
 * Provides the Quick Fix action "VibeGuard: Copier le prompt de correction"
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
      const action = new vscode.CodeAction(
        'VibeGuard: Copier le prompt de correction',
        vscode.CodeActionKind.QuickFix,
      );
      action.diagnostics = [diagnostic];
      action.isPreferred = true;
      action.command = {
        command: 'vibeguard.copyFixPrompt',
        title: 'VibeGuard: Copier le prompt de correction',
        arguments: [document.uri, diagnostic],
      };
      return action;
    });
  }
}
