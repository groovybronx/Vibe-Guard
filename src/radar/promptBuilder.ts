import type { DiagnosticFinding } from '../types';

/**
 * Generates a surgical fix prompt following AGENTS.md Section 6:
 * 1. Cites only the target file and line range.
 * 2. Explains the detected vulnerability in 1 sentence.
 * 3. Enforces minimal fix without refactoring the rest of the file.
 */
export function buildFixPrompt(finding: DiagnosticFinding): string {
  const startLine = finding.range.start.line + 1;
  const endLine = finding.range.end.line + 1;
  const lineRange = startLine === endLine ? `ligne ${startLine}` : `lignes ${startLine}-${endLine}`;

  const cleanRisk = finding.riskSummary.replace(/^Risque\s*:\s*/i, '').trim();

  return [
    `Fichier : \`${finding.fixContext.filePath}\` (${lineRange})`,
    `Faille détectée (${finding.ruleId}) : ${cleanRisk}`,
    '',
    'Extrait concerné :',
    '```',
    finding.fixContext.snippet,
    '```',
    '',
    'Propose le correctif minimal nécessaire sans refactoriser le reste du fichier ni modifier d’autres fonctionnalités.',
  ].join('\n');
}
