import * as vscode from 'vscode';
import { getConfig } from './config';

let outputChannel: vscode.OutputChannel | undefined;

/**
 * Activates the VibeGuard extension and initializes the status bar indicator.
 */
export function activate(context: vscode.ExtensionContext): void {
  outputChannel = vscode.window.createOutputChannel('VibeGuard');
  context.subscriptions.push(outputChannel);

  const config = getConfig();
  outputChannel.appendLine(
    `VibeGuard activated (debounce=${config.radarDebounceMs}ms, warnFiles=${config.blastRadius.warnFiles})`,
  );

  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBarItem.text = '$(shield) VibeGuard';
  statusBarItem.tooltip = 'VibeGuard : protection locale active';
  statusBarItem.show();

  context.subscriptions.push(statusBarItem);
}

/**
 * Deactivates the VibeGuard extension and releases resources.
 */
export function deactivate(): void {
  outputChannel?.dispose();
  outputChannel = undefined;
}
