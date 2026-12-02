import type { DiagnosticFinding, TextRange } from '../../types';

export interface RadarRuleInput {
  filePath: string;
  content: string;
}

export type RadarRule = (input: RadarRuleInput) => DiagnosticFinding[];

interface SecretPattern {
  ruleId: string;
  regex: RegExp;
  riskSummary: string;
  impactSummary: string;
  suggestedAction: string;
}

const HARDCODED_SECRET_PATTERNS: readonly SecretPattern[] = [
  {
    ruleId: 'secrets/openai-key',
    regex: /(['"`])sk-(?:proj-)?[A-Za-z0-9_-]{20,}\1/,
    riskSummary: 'Risque : Une clé API OpenAI est écrite en dur dans le code source.',
    impactSummary:
      'Impact : Toute personne lisant le dépôt ou le bundle client peut l’utiliser à vos frais.',
    suggestedAction: "Déplacer la clé dans une variable d'environnement côté serveur.",
  },
  {
    ruleId: 'secrets/stripe-key',
    regex: /(['"`])[sr]k_live_[A-Za-z0-9]{16,}\1/,
    riskSummary: 'Risque : Une clé secrète Stripe de production est codée en dur.',
    impactSummary:
      'Impact : Un attaquant peut effectuer des remboursements, lire des paiements ou modifier votre compte Stripe.',
    suggestedAction: 'Lire la clé Stripe via process.env côté serveur uniquement.',
  },
  {
    ruleId: 'secrets/anthropic-key',
    regex: /(['"`])sk-ant-[A-Za-z0-9_-]{16,}\1/,
    riskSummary: 'Risque : Une clé API Anthropic est écrite en dur dans le fichier.',
    impactSummary:
      'Impact : Votre quota API peut être consommé abusivement si ce code est partagé ou déployé.',
    suggestedAction: 'Utiliser process.env.ANTHROPIC_API_KEY côté serveur.',
  },
  {
    ruleId: 'secrets/aws-access-key',
    regex: /(['"`])AKIA[0-9A-Z]{16}\1/,
    riskSummary: 'Risque : Une clé d’accès AWS (AKIA...) est codée en dur dans le code.',
    impactSummary:
      'Impact : Vos ressources cloud (S3, bases de données, facturation) peuvent être compromises en quelques minutes.',
    suggestedAction: 'Utiliser des rôles IAM ou des variables d’environnement serveur.',
  },
  {
    ruleId: 'secrets/private-key',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    riskSummary: 'Risque : Une clé privée cryptographique est stockée directement dans le code.',
    impactSummary:
      'Impact : L’identité de vos serveurs ou la signature de vos jetons d’authentification est compromise.',
    suggestedAction: 'Stocker la clé privée dans un gestionnaire de secrets hors du dépôt.',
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
        findings.push({
          ruleId: pattern.ruleId,
          severity: 'critical',
          range: makeRange(lineIdx, match.index, match[0].length),
          riskSummary: pattern.riskSummary,
          impactSummary: pattern.impactSummary,
          fixContext: {
            filePath,
            snippet: line.trim(),
            ruleDescription: pattern.riskSummary,
            suggestedAction: pattern.suggestedAction,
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
        riskSummary:
          'Risque : Une variable secrète utilise un préfixe public (NEXT_PUBLIC_ ou VITE_) exposé au navigateur.',
        impactSummary:
          'Impact : Le secret est embarqué dans le bundle JavaScript public et visible par tous les visiteurs.',
        fixContext: {
          filePath,
          snippet: line.trim(),
          ruleDescription:
            'Exposition d’un secret via une variable d’environnement publique frontend.',
          suggestedAction:
            'Renommer la variable sans préfixe public et déplacer l’appel dans une route API serveur.',
        },
      });
    }
  }

  return findings;
}
