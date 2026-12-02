import * as vscode from 'vscode';
import { t } from '../i18n';
import type { DiagnosticFinding } from '../types';

export interface StoredDiagnosticEntry {
  uri: vscode.Uri;
  diagnostic: vscode.Diagnostic;
  finding: DiagnosticFinding;
}

/**
 * Publishes VibeGuard findings as native VS Code / Antigravity diagnostics
 * and provides pedagogical hover cards (Risk + Concrete Impact).
 */
export class DiagnosticsController implements vscode.HoverProvider, vscode.Disposable {
  private readonly collection: vscode.DiagnosticCollection;
  private readonly entriesByUri = new Map<string, StoredDiagnosticEntry[]>();
  private readonly changeEmitter = new vscode.EventEmitter<void>();

  public readonly onDidChangeDiagnostics = this.changeEmitter.event;

  public constructor() {
    this.collection = vscode.languages.createDiagnosticCollection('vibeguard');
  }

  /**
   * Replaces diagnostics for the given document URI.
   */
  public updateDiagnostics(uri: vscode.Uri, findings: readonly DiagnosticFinding[]): void {
    const entries: StoredDiagnosticEntry[] = findings.map((finding) => {
      const range = new vscode.Range(
        new vscode.Position(finding.range.start.line, finding.range.start.character),
        new vscode.Position(finding.range.end.line, finding.range.end.character),
      );
      const severity =
        finding.severity === 'critical'
          ? vscode.DiagnosticSeverity.Error
          : vscode.DiagnosticSeverity.Warning;

      const diagnostic = new vscode.Diagnostic(
        range,
        `${finding.riskSummary} ${finding.impactSummary}`,
        severity,
      );
      diagnostic.source = 'VibeGuard';
      diagnostic.code = finding.ruleId;

      return { uri, diagnostic, finding };
    });

    const key = uri.toString();
    if (entries.length === 0) {
      this.entriesByUri.delete(key);
      this.collection.delete(uri);
    } else {
      this.entriesByUri.set(key, entries);
      this.collection.set(
        uri,
        entries.map((e) => e.diagnostic),
      );
    }
    this.changeEmitter.fire();
  }

  /**
   * Returns all active diagnostics across open/scanned documents.
   */
  public getAllEntries(): StoredDiagnosticEntry[] {
    const all: StoredDiagnosticEntry[] = [];
    for (const list of this.entriesByUri.values()) {
      all.push(...list);
    }
    return all;
  }

  /**
   * Finds the original `DiagnosticFinding` associated with a VS Code diagnostic.
   */
  public findFindingForDiagnostic(
    uri: vscode.Uri,
    diagnostic: vscode.Diagnostic,
  ): DiagnosticFinding | undefined {
    const entries = this.entriesByUri.get(uri.toString());
    if (!entries) {
      return undefined;
    }

    return entries.find(
      (entry) =>
        entry.diagnostic.code === diagnostic.code &&
        entry.diagnostic.range.isEqual(diagnostic.range),
    )?.finding;
  }

  /**
   * Provides a concise pedagogical hover card when hovering over a VibeGuard diagnostic.
   */
  public provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): vscode.Hover | undefined {
    const entries = this.entriesByUri.get(document.uri.toString());
    if (!entries || entries.length === 0) {
      return undefined;
    }

    const matching = entries.filter((entry) => entry.diagnostic.range.contains(position));
    if (matching.length === 0) {
      return undefined;
    }

    const markdownBlocks = matching.map(({ finding }) => {
      const badge =
        finding.severity === 'critical'
          ? t('diagnostics.severity.critical')
          : t('diagnostics.severity.warning');
      return [
        `**VibeGuard — ${badge}** (\`${finding.ruleId}\`)`,
        '',
        finding.riskSummary,
        '',
        finding.impactSummary,
      ].join('\n');
    });

    const md = new vscode.MarkdownString(markdownBlocks.join('\n\n---\n\n'));
    md.isTrusted = false;
    return new vscode.Hover(md);
  }

  public dispose(): void {
    this.entriesByUri.clear();
    this.collection.dispose();
    this.changeEmitter.dispose();
  }
}
