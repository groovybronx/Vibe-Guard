import { t } from '../../i18n';
import type { DiagnosticFinding, TextRange } from '../../types';

export interface RadarRuleInput {
  filePath: string;
  content: string;
}

export type RadarRule = (input: RadarRuleInput) => DiagnosticFinding[];

const PUBLIC_SECRET_ENV_REGEX =
  /\b(?:process\.env|import\.meta\.env)\.(NEXT_PUBLIC_|VITE_)[A-Z0-9_]*(?:SECRET|KEY|TOKEN|PASSWORD|PASSWD|PRIVATE|CREDENTIAL)[A-Z0-9_]*\b/;

const COMMENT_LINE_REGEX = /^\s*(?:\/\/|\/\*|\*|#)/;

function makeRange(lineIndex: number, startCol: number, matchLength: number): TextRange {
  return {
    start: { line: lineIndex, character: Math.max(0, startCol) },
    end: { line: lineIndex, character: Math.max(0, startCol + matchLength) },
  };
}

/**
 * Detects secrets exposed to client bundles via public env prefixes (`NEXT_PUBLIC_`, `VITE_`).
 * Hardcoded secret scanning is delegated to Gitleaks and GitHub Push Protection.
 * Pure function with zero `vscode` dependency.
 */
export function checkClientEnvExposure({ filePath, content }: RadarRuleInput): DiagnosticFinding[] {
  const findings: DiagnosticFinding[] = [];
  const lines = content.split(/\r?\n/);

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx] ?? '';
    if (COMMENT_LINE_REGEX.test(line)) {
      continue;
    }

    const publicEnvMatch = PUBLIC_SECRET_ENV_REGEX.exec(line);
    if (publicEnvMatch) {
      findings.push({
        ruleId: 'secrets/public-env-exposure',
        severity: 'critical',
        range: makeRange(lineIdx, publicEnvMatch.index, publicEnvMatch[0].length),
        riskSummary: t('radar.secrets.publicEnv.risk'),
        impactSummary: t('radar.secrets.publicEnv.impact'),
        fixContext: {
          filePath,
          snippet: line.trim(),
          ruleDescription: t('radar.secrets.publicEnv.ruleDesc'),
          suggestedAction: t('radar.secrets.publicEnv.action'),
        },
      });
    }
  }

  return findings;
}
