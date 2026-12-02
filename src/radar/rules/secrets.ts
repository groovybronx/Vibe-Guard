import { type MessageKey, t } from '../../i18n';
import type { DiagnosticFinding, TextRange } from '../../types';

export interface RadarRuleInput {
  filePath: string;
  content: string;
}

export type RadarRule = (input: RadarRuleInput) => DiagnosticFinding[];

interface SecretPattern {
  ruleId: string;
  regex: RegExp;
  riskKey: MessageKey;
  impactKey: MessageKey;
  actionKey: MessageKey;
}

const HARDCODED_SECRET_PATTERNS: readonly SecretPattern[] = [
  {
    ruleId: 'secrets/openai-key',
    regex: /(['"`])sk-(?:proj-)?[A-Za-z0-9_-]{20,}\1/,
    riskKey: 'radar.secrets.openai.risk',
    impactKey: 'radar.secrets.openai.impact',
    actionKey: 'radar.secrets.openai.action',
  },
  {
    ruleId: 'secrets/stripe-key',
    regex: /(['"`])[sr]k_live_[A-Za-z0-9]{16,}\1/,
    riskKey: 'radar.secrets.stripe.risk',
    impactKey: 'radar.secrets.stripe.impact',
    actionKey: 'radar.secrets.stripe.action',
  },
  {
    ruleId: 'secrets/anthropic-key',
    regex: /(['"`])sk-ant-[A-Za-z0-9_-]{16,}\1/,
    riskKey: 'radar.secrets.anthropic.risk',
    impactKey: 'radar.secrets.anthropic.impact',
    actionKey: 'radar.secrets.anthropic.action',
  },
  {
    ruleId: 'secrets/aws-access-key',
    regex: /(['"`])AKIA[0-9A-Z]{16}\1/,
    riskKey: 'radar.secrets.aws.risk',
    impactKey: 'radar.secrets.aws.impact',
    actionKey: 'radar.secrets.aws.action',
  },
  {
    ruleId: 'secrets/private-key',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    riskKey: 'radar.secrets.privateKey.risk',
    impactKey: 'radar.secrets.privateKey.impact',
    actionKey: 'radar.secrets.privateKey.action',
  },
];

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
 * Detects hardcoded API keys, private keys, and secrets exposed via public client env prefixes
 * (`NEXT_PUBLIC_`, `VITE_`). Pure function with zero `vscode` dependency.
 */
export function checkSecrets({ filePath, content }: RadarRuleInput): DiagnosticFinding[] {
  const findings: DiagnosticFinding[] = [];
  const lines = content.split(/\r?\n/);

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx] ?? '';
    if (COMMENT_LINE_REGEX.test(line)) {
      continue;
    }

    for (const pattern of HARDCODED_SECRET_PATTERNS) {
      const match = pattern.regex.exec(line);
      if (match) {
        const riskSummary = t(pattern.riskKey);
        findings.push({
          ruleId: pattern.ruleId,
          severity: 'critical',
          range: makeRange(lineIdx, match.index, match[0].length),
          riskSummary,
          impactSummary: t(pattern.impactKey),
          fixContext: {
            filePath,
            snippet: line.trim(),
            ruleDescription: riskSummary,
            suggestedAction: t(pattern.actionKey),
          },
        });
      }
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
