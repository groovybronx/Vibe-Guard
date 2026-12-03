import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { analyzeDocument, isSupportedRadarFile } from './analyzer';
import { checkClientEnvExposure } from './rules/clientEnvExposure';
import { checkCostLoops } from './rules/costLoops';

const FIXTURES_DIR = path.resolve(__dirname, '../../../fixtures');

function readFixture(filename: string): string {
  return readFileSync(path.join(FIXTURES_DIR, filename), 'utf8');
}

describe('Radar rules against fixtures', () => {
  afterEach(() => {
    setLocale('en');
  });

  it('detects client-side public env secret exposure at expected lines in clientEnv.bad.ts', () => {
    setLocale('en');
    const content = readFixture('clientEnv.bad.ts');
    const findings = checkClientEnvExposure({ filePath: 'fixtures/clientEnv.bad.ts', content });

    expect(findings).toHaveLength(2);
    expect(findings.map((f) => f.ruleId)).toEqual([
      'secrets/public-env-exposure',
      'secrets/public-env-exposure',
    ]);
    // 0-based line indices: lines 2 and 3 -> 1, 2
    expect(findings.map((f) => f.range.start.line)).toEqual([1, 2]);
    expect(findings[0]?.riskSummary).toMatch(/^Risk:/);
    expect(findings[0]?.impactSummary).toMatch(/^Impact:/);
  });

  it('localizes findings in French when locale is fr', () => {
    setLocale('fr');
    const content = readFixture('clientEnv.bad.ts');
    const [firstFinding] = checkClientEnvExposure({
      filePath: 'fixtures/clientEnv.bad.ts',
      content,
    });

    expect(firstFinding).toBeDefined();
    expect(firstFinding?.riskSummary).toMatch(/^Risque :/);
    expect(firstFinding?.impactSummary).toMatch(/^Impact :/);
  });

  it('returns 0 findings on clientEnv.safe.ts', () => {
    const content = readFixture('clientEnv.safe.ts');
    const findings = checkClientEnvExposure({ filePath: 'fixtures/clientEnv.safe.ts', content });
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
});

describe('analyzeDocument', () => {
  it('filters supported extensions and ignored directories', () => {
    expect(isSupportedRadarFile('src/app.ts')).toBe(true);
    expect(isSupportedRadarFile('src/App.tsx')).toBe(true);
    expect(isSupportedRadarFile('node_modules/pkg/index.ts')).toBe(false);
    expect(isSupportedRadarFile('dist/extension.js')).toBe(false);
    expect(isSupportedRadarFile('README.md')).toBe(false);
  });

  it('runs all active rules and returns 0 findings on all safe fixtures', async () => {
    for (const safeFile of ['clientEnv.safe.ts', 'costLoops.safe.tsx']) {
      const findings = await analyzeDocument(`fixtures/${safeFile}`, readFixture(safeFile));
      expect(findings).toHaveLength(0);
    }
  });
});
