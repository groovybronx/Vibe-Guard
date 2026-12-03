import { t } from '../i18n';

export const REDACTED_PLACEHOLDER = '[REDACTED_BY_VIBEGUARD]';
const DEFAULT_MAX_ERROR_LINES = 80;
const DEFAULT_MAX_DIFF_LINES = 80;

export interface DebugRadarAlert {
  filePath: string;
  line: number;
  ruleId: string;
  riskSummary: string;
}

export interface DebugContextInput {
  command?: string;
  exitCode?: number;
  errorOutput: string;
  modifiedFiles?: string[];
  diffSnippet?: string;
  radarAlerts?: DebugRadarAlert[];
  maxErrorLines?: number;
  maxDiffLines?: number;
}

// Matches ANSI CSI, OSC, and simple 2-byte ESC sequences.
const ANSI_ESCAPE_REGEX =
  /[\u001b\u009b](?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;

const BRAILLE_SPINNER_REGEX = /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g;
const ZSH_PROMPT_MARKER_REGEX = /(?:^|\n)[ \t]*%[ \t]*$|[ \t]+%[ \t]*$/;

interface SecretPattern {
  regex: RegExp;
  replace: string | ((...args: string[]) => string);
}

const SECRET_PATTERNS: readonly SecretPattern[] = [
  // PEM private key blocks
  {
    regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    replace: REDACTED_PLACEHOLDER,
  },
  // Anthropic API keys
  {
    regex: /\bsk-ant-[a-zA-Z0-9_-]{16,}\b/g,
    replace: REDACTED_PLACEHOLDER,
  },
  // OpenAI API keys (sk-... and sk-proj-...)
  {
    regex: /\bsk-(?:proj-)?[a-zA-Z0-9_-]{20,}\b/g,
    replace: REDACTED_PLACEHOLDER,
  },
  // Stripe live/test secret or restricted keys
  {
    regex: /\b(?:sk|rk)_(?:live|test)_[a-zA-Z0-9]{16,}\b/g,
    replace: REDACTED_PLACEHOLDER,
  },
  // AWS access key IDs
  {
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
    replace: REDACTED_PLACEHOLDER,
  },
  // GitHub tokens
  {
    regex: /\b(?:gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,})\b/g,
    replace: REDACTED_PLACEHOLDER,
  },
  // HTTP Bearer tokens
  {
    regex: /(\bBearer\s+)[A-Za-z0-9._~+/=-]{10,}/gi,
    replace: (_match: string, prefix: string) => `${prefix}${REDACTED_PLACEHOLDER}`,
  },
  // Generic key/token/password/secret assignments
  {
    regex:
      /(\b(?:api[_-]?key|secret|token|password|passwd|auth[_-]?token)\b\s*[:=]\s*['"]?)([^\s'"`,;}{[\]]{8,})(['"]?)/gi,
    replace: (_match: string, prefix: string, value: string, suffix: string) =>
      value === REDACTED_PLACEHOLDER
        ? `${prefix}${value}${suffix}`
        : `${prefix}${REDACTED_PLACEHOLDER}${suffix}`,
  },
];

/**
 * Removes ANSI escape sequences, Braille spinner characters, isolated trailing zsh `%` markers,
 * and normalizes carriage returns from terminal output.
 */
export function stripAnsi(text: string): string {
  return text
    .replace(ANSI_ESCAPE_REGEX, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(BRAILLE_SPINNER_REGEX, '')
    .replace(ZSH_PROMPT_MARKER_REGEX, '');
}

/**
 * Redacts API keys, Bearer tokens, private keys, and other sensitive credentials.
 */
export function redactSecrets(text: string): string {
  let result = text;
  for (const pattern of SECRET_PATTERNS) {
    if (typeof pattern.replace === 'string') {
      result = result.replace(pattern.regex, pattern.replace);
    } else {
      result = result.replace(pattern.regex, pattern.replace);
    }
  }
  return result;
}

/**
 * Truncates a multi-line block to at most `maxLines`.
 * Uses `'tail'` by default (keeps the end of stack traces) or `'head'` (keeps the start of diffs).
 */
export function truncateBlock(
  text: string,
  maxLines: number,
  mode: 'tail' | 'head' = 'tail',
): string {
  if (maxLines <= 0) {
    return '';
  }

  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (normalized.length === 0) {
    return '';
  }

  const lines = normalized.split('\n');
  if (lines.length <= maxLines) {
    return lines.join('\n');
  }

  const omitted = lines.length - maxLines;
  const marker = t('debugPrompt.omittedLines', { count: omitted });

  if (mode === 'head') {
    return [...lines.slice(0, maxLines), marker].join('\n');
  }

  return [marker, ...lines.slice(lines.length - maxLines)].join('\n');
}

/**
 * Assembles a local, redacted, surgical debug prompt in the active locale.
 */
export function buildDebugPrompt(input: DebugContextInput): string {
  const maxErrorLines = input.maxErrorLines ?? DEFAULT_MAX_ERROR_LINES;
  const maxDiffLines = input.maxDiffLines ?? DEFAULT_MAX_DIFF_LINES;

  const cleanedError = truncateBlock(
    redactSecrets(stripAnsi(input.errorOutput)),
    maxErrorLines,
    'tail',
  );
  const sections: string[] = [`# ${t('debugPrompt.header')}`];

  if (input.command && input.command.trim().length > 0) {
    const cleanCommand = redactSecrets(stripAnsi(input.command.trim()));
    sections.push(
      t('debugPrompt.commandLine', {
        command: cleanCommand,
        exitCode: input.exitCode ?? 1,
      }),
    );
  }

  if (cleanedError.length > 0) {
    sections.push('', t('debugPrompt.errorHeader'), '```', cleanedError, '```');
  }

  if (input.modifiedFiles && input.modifiedFiles.length > 0) {
    sections.push(
      '',
      t('debugPrompt.modifiedFilesHeader'),
      ...input.modifiedFiles.map((file) => `- \`${file}\``),
    );
  }

  if (input.diffSnippet && input.diffSnippet.trim().length > 0) {
    const cleanedDiff = truncateBlock(
      redactSecrets(stripAnsi(input.diffSnippet)),
      maxDiffLines,
      'head',
    );
    if (cleanedDiff.length > 0) {
      sections.push('', t('debugPrompt.diffHeader'), '```diff', cleanedDiff, '```');
    }
  }

  if (input.radarAlerts && input.radarAlerts.length > 0) {
    const alertLines = input.radarAlerts.map((alert) => {
      const cleanRisk = redactSecrets(
        alert.riskSummary.replace(/^(?:Risque|Risk)\s*:\s*/i, '').trim(),
      );
      return `- \`${alert.filePath}:${alert.line}\` (${alert.ruleId}): ${cleanRisk}`;
    });
    sections.push('', t('debugPrompt.radarHeader'), ...alertLines);
  }

  sections.push('', t('debugPrompt.constraint'));
  return sections.join('\n');
}
