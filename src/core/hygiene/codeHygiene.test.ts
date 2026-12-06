import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  countSourceLines,
  formatOversizedFilesSummary,
  inspectWorkspaceCodeHygiene,
  isSourceCodeFile,
} from './codeHygiene';

function makeLines(count: number, trailingNewline = true): string {
  const body = Array.from(
    { length: count },
    (_, idx) => `const line_${idx + 1} = ${idx + 1};`,
  ).join('\n');
  return trailingNewline ? `${body}\n` : body;
}

describe('codeHygiene', () => {
  it('filters polyglot source files while excluding tests, declarations, bundles, and ignored dirs', () => {
    expect(isSourceCodeFile('src/app.ts')).toBe(true);
    expect(isSourceCodeFile('api/main.py')).toBe(true);
    expect(isSourceCodeFile('cmd/server/main.go')).toBe(true);
    expect(isSourceCodeFile('src/lib.rs')).toBe(true);

    expect(isSourceCodeFile('src/app.test.ts')).toBe(false);
    expect(isSourceCodeFile('src/app.spec.tsx')).toBe(false);
    expect(isSourceCodeFile('cmd/server/main_test.go')).toBe(false);
    expect(isSourceCodeFile('tests/test_api.py')).toBe(false);
    expect(isSourceCodeFile('api/main_test.py')).toBe(false);
    expect(isSourceCodeFile('src/types.d.ts')).toBe(false);
    expect(isSourceCodeFile('public/vendor.min.js')).toBe(false);
    expect(isSourceCodeFile('node_modules/pkg/index.js')).toBe(false);
    expect(isSourceCodeFile('.venv/lib/site.py')).toBe(false);
    expect(isSourceCodeFile('fixtures/big.ts')).toBe(false);
    expect(isSourceCodeFile('README.md')).toBe(false);
  });

  it('counts source lines accurately with or without a trailing newline', () => {
    expect(countSourceLines('')).toBe(0);
    expect(countSourceLines('single')).toBe(1);
    expect(countSourceLines('\n')).toBe(1);
    expect(countSourceLines(makeLines(500, true))).toBe(500);
    expect(countSourceLines(makeLines(500, false))).toBe(500);
    expect(countSourceLines(makeLines(501, true))).toBe(501);
  });

  it('detects oversized polyglot source files, ignores <= 500 LOC, and skips symlinks/ignored dirs', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-hygiene-'));
    try {
      await mkdir(path.join(tmpDir, 'src'), { recursive: true });
      await mkdir(path.join(tmpDir, 'py'), { recursive: true });
      await mkdir(path.join(tmpDir, 'node_modules', 'dep'), { recursive: true });
      await mkdir(path.join(tmpDir, '.venv'), { recursive: true });

      await writeFile(path.join(tmpDir, 'src', 'exact500.ts'), makeLines(500), 'utf8');
      await writeFile(path.join(tmpDir, 'src', 'big.ts'), makeLines(520), 'utf8');
      await writeFile(path.join(tmpDir, 'src', 'big.test.ts'), makeLines(650), 'utf8');
      await writeFile(path.join(tmpDir, 'py', 'worker.py'), makeLines(610), 'utf8');
      await writeFile(path.join(tmpDir, 'node_modules', 'dep', 'index.js'), makeLines(800), 'utf8');
      await writeFile(path.join(tmpDir, '.venv', 'site.py'), makeLines(800), 'utf8');
      await symlink(path.join(tmpDir, 'src', 'big.ts'), path.join(tmpDir, 'src', 'link.ts'));

      const report = await inspectWorkspaceCodeHygiene(tmpDir);
      expect(report.thresholdLines).toBe(500);
      expect(report.truncated).toBe(false);
      expect(report.scannedFiles).toBe(3);
      expect(report.oversizedFiles).toEqual([
        { filePath: 'py/worker.py', lineCount: 610 },
        { filePath: 'src/big.ts', lineCount: 520 },
      ]);
      expect(formatOversizedFilesSummary(report.oversizedFiles)).toBe(
        'py/worker.py (610 LOC), src/big.ts (520 LOC)',
      );
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('respects maxFilesScanned, maxFileBytes, and formats truncated summaries', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-hygiene-bounds-'));
    try {
      await mkdir(path.join(tmpDir, 'src'), { recursive: true });
      await writeFile(path.join(tmpDir, 'src', 'a.ts'), makeLines(10), 'utf8');
      await writeFile(path.join(tmpDir, 'src', 'b.ts'), makeLines(10), 'utf8');
      await writeFile(path.join(tmpDir, 'src', 'c.ts'), makeLines(10), 'utf8');
      await writeFile(path.join(tmpDir, 'src', 'huge.ts'), 'x'.repeat(2048), 'utf8');

      const capped = await inspectWorkspaceCodeHygiene(tmpDir, {
        maxFilesScanned: 2,
        maxFileBytes: 1024,
      });
      expect(capped.truncated).toBe(true);
      expect(capped.scannedFiles).toBe(2);

      expect(
        formatOversizedFilesSummary([
          { filePath: 'a.ts', lineCount: 900 },
          { filePath: 'b.ts', lineCount: 800 },
          { filePath: 'c.ts', lineCount: 700 },
          { filePath: 'd.ts', lineCount: 600 },
        ]),
      ).toBe('a.ts (900 LOC), b.ts (800 LOC), c.ts (700 LOC) (+1 more)');
      expect(formatOversizedFilesSummary([])).toBeNull();
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
