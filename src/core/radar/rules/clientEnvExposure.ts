import { t } from '../../i18n';
import type { DiagnosticFinding, TextRange } from '../../types';

export interface RadarRuleInput {
  filePath: string;
  content: string;
}

export type RadarRule = (input: RadarRuleInput) => DiagnosticFinding[];

const PUBLIC_SECRET_KEY_PATTERN =
  '(?:NEXT_PUBLIC_|VITE_)[A-Z0-9_]*(?:SECRET|KEY|TOKEN|PASSWORD|PASSWD|PRIVATE|CREDENTIAL)[A-Z0-9_]*';

const PUBLIC_SECRET_ACCESS_REGEX = new RegExp(
  `\\b(?:process\\.env|import\\.meta\\.env)(?:\\?\\.|\\.)(${PUBLIC_SECRET_KEY_PATTERN})\\b|\\b(?:process\\.env|import\\.meta\\.env)\\s*(?:\\?\\.)?\\s*\\[\\s*['"\`](${PUBLIC_SECRET_KEY_PATTERN})['"\`]\\s*\\]`,
  'g',
);

const ENV_DESTRUCTURE_REGEX = /\{([^{}]*)\}\s*=\s*(?:process\.env|import\.meta\.env)\b/g;

const PUBLIC_SECRET_IDENTIFIER_REGEX = new RegExp(`\\b${PUBLIC_SECRET_KEY_PATTERN}\\b`, 'g');

const COMMENT_LINE_REGEX = /^\s*(?:\/\/|\/\*|\*|#)/;

/**
 * Replaces JS/TS single-line (`//`) and block (`/* ... *\/`) comments outside string/template
 * literals with spaces while preserving newlines and character offsets.
 */
function maskJsComments(content: string): string {
  const out: string[] = [];
  let i = 0;
  const len = content.length;

  while (i < len) {
    const ch = content[i];
    const next = content[i + 1];

    // String or template literals: copy verbatim, respecting backslash escapes
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out.push(ch);
      i += 1;
      while (i < len) {
        const inner = content[i];
        out.push(inner);
        if (inner === '\\' && i + 1 < len) {
          out.push(content[i + 1]);
          i += 2;
          continue;
        }
        i += 1;
        if (inner === quote) {
          break;
        }
      }
      continue;
    }

    // Single-line comment
    if (ch === '/' && next === '/') {
      out.push(' ', ' ');
      i += 2;
      while (i < len && content[i] !== '\n' && content[i] !== '\r') {
        out.push(' ');
        i += 1;
      }
      continue;
    }

    // Multi-line block comment
    if (ch === '/' && next === '*') {
      out.push(' ', ' ');
      i += 2;
      while (i < len) {
        if (content[i] === '*' && content[i + 1] === '/') {
          out.push(' ', ' ');
          i += 2;
          break;
        }
        const c = content[i];
        out.push(c === '\n' || c === '\r' ? c : ' ');
        i += 1;
      }
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join('');
}

function makeRange(lineIndex: number, startCol: number, matchLength: number): TextRange {
  return {
    start: { line: lineIndex, character: Math.max(0, startCol) },
    end: { line: lineIndex, character: Math.max(0, startCol + matchLength) },
  };
}

function buildLineStarts(content: string): number[] {
  const starts: number[] = [0];
  for (let i = 0; i < content.length; i += 1) {
    if (content[i] === '\n') {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLineCol(
  lineStarts: readonly number[],
  offset: number,
): { line: number; col: number } {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const start = lineStarts[mid] ?? 0;
    const nextStart = lineStarts[mid + 1] ?? Number.MAX_SAFE_INTEGER;
    if (offset >= start && offset < nextStart) {
      return { line: mid, col: offset - start };
    }
    if (offset < start) {
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  const lastLine = Math.max(0, lineStarts.length - 1);
  return { line: lastLine, col: Math.max(0, offset - (lineStarts[lastLine] ?? 0)) };
}

function createExposureFinding(
  filePath: string,
  lineIdx: number,
  startCol: number,
  matchLength: number,
  snippet: string,
): DiagnosticFinding {
  return {
    ruleId: 'secrets/public-env-exposure',
    severity: 'critical',
    range: makeRange(lineIdx, startCol, matchLength),
    riskSummary: t('radar.secrets.publicEnv.risk'),
    impactSummary: t('radar.secrets.publicEnv.impact'),
    fixContext: {
      filePath,
      snippet: snippet.trim(),
      ruleDescription: t('radar.secrets.publicEnv.ruleDesc'),
      suggestedAction: t('radar.secrets.publicEnv.action'),
    },
  };
}

/**
 * Detects secrets exposed to client bundles via public env prefixes (`NEXT_PUBLIC_`, `VITE_`),
 * including dot access, bracket access, destructuring, and multiple exposures on the same line.
 * Hardcoded secret scanning is delegated to Gitleaks and GitHub Push Protection.
 * Pure function with zero `vscode` dependency.
 */
export function checkClientEnvExposure({ filePath, content }: RadarRuleInput): DiagnosticFinding[] {
  const findings: DiagnosticFinding[] = [];
  const seenPositions = new Set<string>();
  const rawLines = content.split(/\r?\n/);
  const maskedContent = maskJsComments(content);
  const lines = maskedContent.split(/\r?\n/);

  const pushUnique = (
    lineIdx: number,
    startCol: number,
    matchLength: number,
    snippet: string,
  ): void => {
    const key = `${lineIdx}:${startCol}`;
    if (seenPositions.has(key)) {
      return;
    }
    seenPositions.add(key);
    findings.push(createExposureFinding(filePath, lineIdx, startCol, matchLength, snippet));
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx] ?? '';
    if (COMMENT_LINE_REGEX.test(line)) {
      continue;
    }

    PUBLIC_SECRET_ACCESS_REGEX.lastIndex = 0;
    let match = PUBLIC_SECRET_ACCESS_REGEX.exec(line);
    while (match !== null) {
      pushUnique(lineIdx, match.index, match[0].length, rawLines[lineIdx] ?? line);
      match = PUBLIC_SECRET_ACCESS_REGEX.exec(line);
    }
  }

  // Detect single-line and multi-line destructuring from process.env / import.meta.env
  const lineStarts = buildLineStarts(maskedContent);
  ENV_DESTRUCTURE_REGEX.lastIndex = 0;
  let destructureMatch = ENV_DESTRUCTURE_REGEX.exec(maskedContent);
  while (destructureMatch !== null) {
    const inner = destructureMatch[1] ?? '';
    const innerStartOffset = destructureMatch.index + 1;
    PUBLIC_SECRET_IDENTIFIER_REGEX.lastIndex = 0;
    let idMatch = PUBLIC_SECRET_IDENTIFIER_REGEX.exec(inner);
    while (idMatch !== null) {
      const absoluteOffset = innerStartOffset + idMatch.index;
      const { line, col } = offsetToLineCol(lineStarts, absoluteOffset);
      const lineText = lines[line] ?? '';
      if (!COMMENT_LINE_REGEX.test(lineText)) {
        pushUnique(line, col, idMatch[0].length, rawLines[line] ?? lineText);
      }
      idMatch = PUBLIC_SECRET_IDENTIFIER_REGEX.exec(inner);
    }
    destructureMatch = ENV_DESTRUCTURE_REGEX.exec(maskedContent);
  }

  findings.sort((a, b) => {
    if (a.range.start.line !== b.range.start.line) {
      return a.range.start.line - b.range.start.line;
    }
    return a.range.start.character - b.range.start.character;
  });

  return findings;
}
