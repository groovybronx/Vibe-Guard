import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { analyzeDocument, isSupportedRadarFile } from './analyzer';
import { buildFixPrompt } from './promptBuilder';
import { checkCostLoops } from './rules/costLoops';
import { checkSecrets } from './rules/secrets';
import { checkSecurity } from './rules/security';

const FIXTURES_DIR = path.resolve(__dirname, '../../fixtures');

function readFixture(filename: string): string {
  return readFileSync(path.join(FIXTURES_DIR, filename), 'utf8');
}

describe('Radar rules against fixtures', () => {
  it('detects all exposed secrets at expected lines in secrets.bad.ts', () => {
    const content = readFixture('secrets.bad.ts');
    const findings = checkSecrets({ filePath: 'fixtures/secrets.bad.ts', content });

    expect(findings).toHaveLength(4);
    expect(findings.map((f) => f.ruleId)).toEqual([
      'secrets/openai-key',
      'secrets/stripe-key',
      'secrets/public-env-exposure',
      'secrets/public-env-exposure',
    ]);
    // 0-based line indices: lines 2, 5, 8, 9 -> 1, 4, 7, 8
    expect(findings.map((f) => f.range.start.line)).toEqual([1, 4, 7, 8]);
  });

  it('returns 0 findings on secrets.safe.ts', () => {
    const content = readFixture('secrets.safe.ts');
    const findings = checkSecrets({ filePath: 'fixtures/secrets.safe.ts', content });
    expect(findings).toHaveLength(0);
  });

  it('detects infinite cost loops at expected lines in costLoops.bad.tsx', () => {
    const content = readFixture('costLoops.bad.tsx');
    const findings = checkCostLoops({ filePath: 'fixtures/costLoops.bad.tsx', content });

    expect(findings).toHaveLength(2);
    expect(findings.map((f) => f.ruleId)).toEqual([
      'cost-loops/missing-deps',
      'cost-loops/mutated-dependency',
    ]);
    // 0-based line indices: lines 8 and 18 -> 7, 17
    expect(findings.map((f) => f.range.start.line)).toEqual([7, 17]);
  });

  it('returns 0 findings on costLoops.safe.tsx', () => {
    const content = readFixture('costLoops.safe.tsx');
    const findings = checkCostLoops({ filePath: 'fixtures/costLoops.safe.tsx', content });
    expect(findings).toHaveLength(0);
  });

  it('detects CORS, unprotected route, and sensitive logs at expected lines in security.bad.ts', () => {
    const content = readFixture('security.bad.ts');
    const findings = checkSecurity({ filePath: 'fixtures/security.bad.ts', content });

    expect(findings).toHaveLength(4);
    expect(findings.map((f) => f.ruleId)).toEqual([
      'security/permissive-cors',
      'security/unprotected-mutative-route',
      'security/sensitive-console-log',
      'security/sensitive-console-log',
    ]);
    // 0-based line indices: lines 8, 15, 17, 18 -> 7, 14, 16, 17
    expect(findings.map((f) => f.range.start.line)).toEqual([7, 14, 16, 17]);
  });

  it('returns 0 findings on security.safe.ts', () => {
    const content = readFixture('security.safe.ts');
    const findings = checkSecurity({ filePath: 'fixtures/security.safe.ts', content });
    expect(findings).toHaveLength(0);
  });
});

describe('analyzeDocument', () => {
  it('filters supported extensions and ignored directories', () => {
    expect(isSupportedRadarFile('src/app.ts')).toBe(true);
    expect(isSupportedRadarFile('src/App.tsx')).toBe(true);
    expect(isSupportedRadarFile('server.py')).toBe(true);
    expect(isSupportedRadarFile('.env.local')).toBe(true);
    expect(isSupportedRadarFile('node_modules/pkg/index.ts')).toBe(false);
    expect(isSupportedRadarFile('dist/extension.js')).toBe(false);
    expect(isSupportedRadarFile('README.md')).toBe(false);
  });

  it('runs all active rules and returns 0 findings on all safe fixtures', async () => {
    for (const safeFile of ['secrets.safe.ts', 'costLoops.safe.tsx', 'security.safe.ts']) {
      const findings = await analyzeDocument(`fixtures/${safeFile}`, readFixture(safeFile));
      expect(findings).toHaveLength(0);
    }
  });
});

describe('buildFixPrompt', () => {
  afterEach(() => {
    setLocale('en');
  });

  it('formats a surgical prompt in French when locale is fr', () => {
    setLocale('fr');
    const content = readFixture('secrets.bad.ts');
    const [firstFinding] = checkSecrets({ filePath: 'fixtures/secrets.bad.ts', content });
    expect(firstFinding).toBeDefined();
    expect(firstFinding!.riskSummary).toMatch(/^Risque :/);

    const prompt = buildFixPrompt(firstFinding!);
    expect(prompt).toContain('fixtures/secrets.bad.ts');
    expect(prompt).toContain('ligne 2');
    expect(prompt).toContain('secrets/openai-key');
    expect(prompt).toContain(
      'Propose le correctif minimal nécessaire sans refactoriser le reste du fichier ni modifier d’autres fonctionnalités.',
    );
  });

  it('formats a surgical prompt and Radar findings in English when locale is en', () => {
    setLocale('en');
    const content = readFixture('secrets.bad.ts');
    const [firstFinding] = checkSecrets({ filePath: 'fixtures/secrets.bad.ts', content });
    expect(firstFinding).toBeDefined();
    expect(firstFinding!.riskSummary).toMatch(/^Risk:/);
    expect(firstFinding!.impactSummary).toMatch(/^Impact:/);

    const prompt = buildFixPrompt(firstFinding!);
    expect(prompt).toContain('fixtures/secrets.bad.ts');
    expect(prompt).toContain('line 2');
    expect(prompt).toContain('secrets/openai-key');
    expect(prompt).toContain(
      'Propose the minimal fix required without refactoring the rest of the file or modifying other features.',
    );
  });
});
