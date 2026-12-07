import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeDocument,
  collectWorkspaceRadarFiles,
  isSupportedRadarFile,
  type RadarRuleErrorInfo,
} from './analyzer';
import { checkClientEnvExposure } from './rules/clientEnvExposure';
import { checkCostLoops } from './rules/costLoops';
import type { RadarRule } from './rules';

const FIXTURES_DIR = path.resolve(__dirname, '../../../fixtures');

function readFixture(filename: string): string {
  return readFileSync(path.join(FIXTURES_DIR, filename), 'utf8');
}

describe('Radar rules against fixtures', () => {
  it('detects client-side public env secret exposure at expected lines in clientEnv.bad.ts', () => {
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

  it('returns 0 findings on clientEnv.safe.ts', () => {
    const content = readFixture('clientEnv.safe.ts');
    const findings = checkClientEnvExposure({ filePath: 'fixtures/clientEnv.safe.ts', content });
    expect(findings).toHaveLength(0);
  });

  it('detects multiple exposures on one line, bracket access, optional chaining, and destructuring', () => {
    const content = [
      'const pair = [process.env.NEXT_PUBLIC_STRIPE_SECRET, import.meta.env.VITE_OPENAI_KEY];',
      "const bracketA = process.env['NEXT_PUBLIC_JWT_TOKEN'];",
      'const bracketB = import.meta.env?.["VITE_AUTH_SECRET"];',
      'const { NEXT_PUBLIC_APP_URL, NEXT_PUBLIC_PRIVATE_KEY: privKey } = process.env;',
      'const {',
      '  VITE_SERVICE_TOKEN,',
      '  VITE_THEME',
      '} = import.meta.env;',
      '// process.env.NEXT_PUBLIC_IGNORED_SECRET',
    ].join('\n');

    const findings = checkClientEnvExposure({ filePath: 'src/config.ts', content });
    expect(findings).toHaveLength(6);
    expect(findings.map((f) => f.range.start.line)).toEqual([0, 0, 1, 2, 3, 5]);
  });

  it('ignores multi-line block comments and trailing inline comments without ignoring strings or real code', () => {
    const content = [
      '/*',
      'process.env.NEXT_PUBLIC_BLOCK_SECRET',
      'const { VITE_BLOCK_TOKEN } = import.meta.env;',
      '*/',
      'const label = "/* not a comment */";',
      'const safe = "ok"; // process.env.NEXT_PUBLIC_INLINE_SECRET',
      'const real = process.env.NEXT_PUBLIC_REAL_SECRET;',
    ].join('\n');

    const findings = checkClientEnvExposure({ filePath: 'src/comments.ts', content });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.range.start.line).toBe(6);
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

  it('detects optional-chained calls and explicit undefined/void 0 dependency arguments', () => {
    const content = [
      'function Component({ openai, count, setCount }) {',
      '  React?.useEffect(() => {',
      '    openai?.chat?.completions?.create({ model: "gpt-4o" });',
      '  });',
      '  useEffect(() => {',
      '    fetch?.("/api/items");',
      '  }, undefined);',
      '  useEffect(() => {',
      '    fetch("/api/other");',
      '  }, void 0);',
      '  useEffect(() => {',
      '    fetch("/api/count");',
      '    setCount?.(count + 1);',
      '  }, [count]);',
      '}',
    ].join('\n');

    const findings = checkCostLoops({ filePath: 'src/Component.tsx', content });
    expect(findings.map((f) => f.ruleId)).toEqual([
      'cost-loops/missing-deps',
      'cost-loops/missing-deps',
      'cost-loops/missing-deps',
      'cost-loops/mutated-dependency',
    ]);
    expect(findings.map((f) => f.range.start.line)).toEqual([1, 4, 7, 10]);
  });

  it('returns 0 findings on costLoops.safe.tsx', () => {
    const content = readFixture('costLoops.safe.tsx');
    const findings = checkCostLoops({ filePath: 'fixtures/costLoops.safe.tsx', content });
    expect(findings).toHaveLength(0);
  });

  it('detects nested async helper network calls inside useEffect without deps and tolerates partial syntax', () => {
    const content = [
      'function Panel() {',
      '  useEffect(() => {',
      '    async function load() {',
      '      await fetch("/api/panel");',
      '    }',
      '    void load();',
      '  });',
      '}',
    ].join('\n');

    const findings = checkCostLoops({ filePath: 'src/Panel.tsx', content });
    expect(findings).toHaveLength(1);
    expect(findings[0]?.ruleId).toBe('cost-loops/missing-deps');

    const brokenSyntax = 'useEffect(() => { fetch("/api/x"); }';
    const recovered = checkCostLoops({ filePath: 'src/Broken.tsx', content: brokenSyntax });
    expect(recovered.length).toBeGreaterThanOrEqual(0);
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

  it('surfaces rule errors via onRuleError without aborting subsequent rules', async () => {
    const errors: RadarRuleErrorInfo[] = [];
    const throwingRule: RadarRule = () => {
      throw new Error('boom');
    };

    const findings = await analyzeDocument(
      'src/leak.ts',
      'const key = process.env.NEXT_PUBLIC_STRIPE_SECRET;',
      [throwingRule, checkClientEnvExposure],
      {
        onRuleError: (info) => {
          errors.push(info);
        },
      },
    );

    expect(errors).toHaveLength(1);
    expect(errors[0]?.filePath).toBe('src/leak.ts');
    expect(errors[0]?.error.message).toBe('boom');
    expect(findings).toHaveLength(1);
    expect(findings[0]?.ruleId).toBe('secrets/public-env-exposure');
  });

  it('collectWorkspaceRadarFiles skips ignored directories, sorts paths deterministically, and handles missing roots gracefully', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-radar-walk-'));
    try {
      await mkdir(path.join(tmpDir, 'src'), { recursive: true });
      await mkdir(path.join(tmpDir, 'node_modules', 'pkg'), { recursive: true });
      await writeFile(path.join(tmpDir, 'src', 'z.ts'), 'export const z = 1;', 'utf8');
      await writeFile(path.join(tmpDir, 'src', 'a.ts'), 'export const a = 1;', 'utf8');
      await writeFile(path.join(tmpDir, 'src', 'notes.md'), '# Notes', 'utf8');
      await writeFile(
        path.join(tmpDir, 'node_modules', 'pkg', 'ignored.ts'),
        'export const y = 2;',
        'utf8',
      );

      const files = await collectWorkspaceRadarFiles(tmpDir);
      expect(files).toEqual(['src/a.ts', 'src/z.ts']);

      const missing = await collectWorkspaceRadarFiles(path.join(tmpDir, 'does-not-exist'));
      expect(missing).toEqual([]);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
