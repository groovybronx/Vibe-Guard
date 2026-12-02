import { t } from '../i18n';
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
  const lineRange =
    startLine === endLine
      ? t('prompt.lineSingle', { line: startLine })
      : t('prompt.lineRange', { start: startLine, end: endLine });

  const cleanRisk = finding.riskSummary.replace(/^(?:Risque|Risk)\s*:\s*/i, '').trim();

  return [
    t('prompt.file', { filePath: finding.fixContext.filePath, lineRange }),
    t('prompt.flaw', { ruleId: finding.ruleId, risk: cleanRisk }),
    '',
    t('prompt.snippetHeader'),
    '```',
    finding.fixContext.snippet,
    '```',
    '',
    t('prompt.constraint'),
  ].join('\n');
}
