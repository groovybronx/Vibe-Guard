import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import {
  buildDebugPrompt,
  REDACTED_PLACEHOLDER,
  redactSecrets,
  stripAnsi,
  truncateBlock,
} from './debugPackager';

describe('debugPackager', () => {
  afterEach(() => {
    setLocale('en');
  });

  it('strips ANSI color and control sequences', () => {
    const raw =
      '\u001b[31mError:\u001b[0m \u001b[1mCannot find module\u001b[22m\r\n\u001b[32mDone\u001b[39m';
    expect(stripAnsi(raw)).toBe('Error: Cannot find module\nDone');
  });

  it('strips Braille spinner characters and isolated trailing zsh % markers', () => {
    const raw = '⠋⠙⠹ Building 100%...\n⠸⠼⠴ Done\n%  ';
    expect(stripAnsi(raw)).toBe(' Building 100%...\n Done');

    const inlineZsh = 'Partial output   %';
    expect(stripAnsi(inlineZsh)).toBe('Partial output');
  });

  it('redacts OpenAI, Stripe, and Bearer tokens', () => {
    const sample = [
      'OPENAI_API_KEY=sk-proj-1234567890abcdef1234567890abcdef',
      'STRIPE_KEY=sk_live_51AbCdEfGhIjKlMnOpQrStUvWxYz',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig',
    ].join('\n');

    const redacted = redactSecrets(sample);
    expect(redacted).not.toContain('sk-proj-');
    expect(redacted).not.toContain('sk_live_');
    expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(redacted).toContain(`Bearer ${REDACTED_PLACEHOLDER}`);
    expect(redacted.match(/\[REDACTED_BY_VIBEGUARD\]/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('truncates long logs keeping the tail and diffs keeping the head', () => {
    setLocale('en');
    const lines = Array.from({ length: 12 }, (_, idx) => `line-${idx + 1}`).join('\n');

    const tailTruncated = truncateBlock(lines, 4);
    expect(tailTruncated).toContain('... (8 line(s) omitted) ...');
    expect(tailTruncated).toContain('line-9');
    expect(tailTruncated).toContain('line-12');
    expect(tailTruncated).not.toContain('line-1\n');

    const headTruncated = truncateBlock(lines, 4, 'head');
    expect(headTruncated).toContain('... (8 line(s) omitted) ...');
    expect(headTruncated).toContain('line-1');
    expect(headTruncated).toContain('line-4');
    expect(headTruncated).not.toContain('line-12');
  });

  it('builds a structured surgical debug prompt in English', () => {
    setLocale('en');
    const prompt = buildDebugPrompt({
      command: 'npm test',
      exitCode: 1,
      errorOutput:
        '\u001b[31mFAIL\u001b[0m src/auth.ts\nAuthorization: Bearer supersecret_token_12345',
      modifiedFiles: ['src/auth.ts'],
      diffSnippet:
        'diff --git a/src/auth.ts b/src/auth.ts\n+const key = "sk_live_51AbCdEfGhIjKlMnOpQrStUv";',
      radarAlerts: [
        {
          filePath: 'src/auth.ts',
          line: 12,
          ruleId: 'secrets/stripe',
          riskSummary: 'Risk: A live Stripe secret key is hardcoded in the file.',
        },
      ],
    });

    expect(prompt.startsWith('# ')).toBe(true);
    expect(prompt).toContain('# Surgical Debug Context (generated locally by VibeGuard):');
    expect(prompt).toContain('Failed command: `npm test` (exit code 1)');
    expect(prompt).not.toContain('\u001b[');
    expect(prompt).not.toContain('supersecret_token_12345');
    expect(prompt).not.toContain('sk_live_51AbCdEfGhIjKlMnOpQrStUv');
    expect(prompt).toContain(REDACTED_PLACEHOLDER);
    expect(prompt).toContain('- `src/auth.ts`');
    expect(prompt).toContain(
      '`src/auth.ts:12` (secrets/stripe): A live Stripe secret key is hardcoded in the file.',
    );
    expect(prompt).toContain('1. Hypothesis -> 2. Root cause -> 3. Minimal fix');
  });

  it('builds a structured surgical debug prompt in French', () => {
    setLocale('fr');
    const prompt = buildDebugPrompt({
      command: 'npm run build',
      exitCode: 2,
      errorOutput: 'TypeError: Cannot read properties of undefined',
      modifiedFiles: ['src/index.ts'],
      diffSnippet: 'diff --git a/src/index.ts b/src/index.ts\n+console.log(x);',
      radarAlerts: [
        {
          filePath: 'src/index.ts',
          line: 4,
          ruleId: 'security/sensitive-log',
          riskSummary: 'Risque : Un appel `console` journalise des données sensibles.',
        },
      ],
    });

    expect(prompt.startsWith('# ')).toBe(true);
    expect(prompt).toContain('# Contexte de debug chirurgical (généré localement par VibeGuard) :');
    expect(prompt).toContain('Commande en échec : `npm run build` (code de sortie 2)');
    expect(prompt).toContain('Fichiers modifiés :');
    expect(prompt).toContain('Extrait du diff Git récent :');
    expect(prompt).toContain('Alertes VibeGuard Radar actives sur les fichiers touchés :');
    expect(prompt).toContain('1. Hypothèse → 2. Cause racine → 3. Correctif minimal');
  });
});
