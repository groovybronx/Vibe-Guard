import { describe, expect, it } from 'vitest';
import type { VibeGuardConfig } from '../types';
import {
  evaluateBlastRadius,
  isIgnoredPath,
  matchesSensitivePath,
  parseNumstat,
} from './blastRadius';

const TEST_CONFIG: VibeGuardConfig = {
  language: 'en',
  blastRadius: {
    warnFiles: 5,
    criticalFiles: 10,
    warnDeletedLines: 250,
    criticalDeletedLines: 500,
  },
  sensitivePaths: [
    '**/.env*',
    '**/auth/**',
    '**/migrations/**',
    '**/prisma/schema.prisma',
    '**/drizzle/**',
    'package.json',
  ],
  radarDebounceMs: 300,
  autoSnapshot: {
    enabled: true,
    cooldownMs: 120_000,
    maxRetained: 20,
  },
};

describe('isIgnoredPath', () => {
  it('ignores build artifacts, dependencies and lockfiles', () => {
    expect(isIgnoredPath('node_modules/vitest/index.js')).toBe(true);
    expect(isIgnoredPath('.git/HEAD')).toBe(true);
    expect(isIgnoredPath('dist/extension.js')).toBe(true);
    expect(isIgnoredPath('.next/server/app.js')).toBe(true);
    expect(isIgnoredPath('build/output.js')).toBe(true);
    expect(isIgnoredPath('coverage/lcov.info')).toBe(true);
    expect(isIgnoredPath('package-lock.json')).toBe(true);
    expect(isIgnoredPath('apps/web/pnpm-lock.yaml')).toBe(true);
    expect(isIgnoredPath('yarn.lock')).toBe(true);
  });

  it('keeps source files and package.json', () => {
    expect(isIgnoredPath('src/extension.ts')).toBe(false);
    expect(isIgnoredPath('package.json')).toBe(false);
    expect(isIgnoredPath('.env.local')).toBe(false);
  });
});

describe('matchesSensitivePath', () => {
  it('detects sensitive paths matching configured globs', () => {
    expect(matchesSensitivePath('.env', TEST_CONFIG.sensitivePaths)).toBe(true);
    expect(matchesSensitivePath('.env.local', TEST_CONFIG.sensitivePaths)).toBe(true);
    expect(matchesSensitivePath('apps/api/.env.production', TEST_CONFIG.sensitivePaths)).toBe(true);
    expect(matchesSensitivePath('src/auth/session.ts', TEST_CONFIG.sensitivePaths)).toBe(true);
    expect(matchesSensitivePath('auth/login.ts', TEST_CONFIG.sensitivePaths)).toBe(true);
    expect(matchesSensitivePath('db/migrations/001_init.sql', TEST_CONFIG.sensitivePaths)).toBe(
      true,
    );
    expect(matchesSensitivePath('prisma/schema.prisma', TEST_CONFIG.sensitivePaths)).toBe(true);
    expect(matchesSensitivePath('package.json', TEST_CONFIG.sensitivePaths)).toBe(true);
  });

  it('does not trigger on regular application files', () => {
    expect(matchesSensitivePath('src/components/Button.tsx', TEST_CONFIG.sensitivePaths)).toBe(
      false,
    );
    expect(matchesSensitivePath('src/utils/envHelper.ts', TEST_CONFIG.sensitivePaths)).toBe(false);
  });
});

describe('parseNumstat', () => {
  it('parses standard and binary numstat lines', () => {
    const raw = ['12\t4\tsrc/index.ts', '-\t-\tassets/logo.png', '0\t30\tsrc/old.ts'].join('\n');
    expect(parseNumstat(raw)).toEqual([
      { filePath: 'src/index.ts', added: 12, deleted: 4 },
      { filePath: 'assets/logo.png', added: 0, deleted: 0 },
      { filePath: 'src/old.ts', added: 0, deleted: 30 },
    ]);
  });
});

describe('evaluateBlastRadius', () => {
  it('returns safe when within thresholds', () => {
    const entries = [
      { filePath: 'src/a.ts', added: 10, deleted: 5 },
      { filePath: 'src/b.ts', added: 20, deleted: 10 },
      { filePath: 'node_modules/pkg/index.js', added: 1000, deleted: 900 },
      { filePath: 'package-lock.json', added: 500, deleted: 400 },
    ];
    const report = evaluateBlastRadius(entries, [], TEST_CONFIG, 1234);
    expect(report).toEqual({
      level: 'safe',
      changedFiles: 2,
      addedLines: 30,
      deletedLines: 15,
      sensitiveFilesTouched: [],
      timestamp: 1234,
    });
  });

  it('returns warning when changed files exceed 5 or deleted lines exceed 250', () => {
    const sixFiles = Array.from({ length: 6 }, (_, i) => ({
      filePath: `src/f${i}.ts`,
      added: 1,
      deleted: 1,
    }));
    expect(evaluateBlastRadius(sixFiles, [], TEST_CONFIG).level).toBe('warning');

    const manyDeletions = [{ filePath: 'src/big.ts', added: 0, deleted: 251 }];
    expect(evaluateBlastRadius(manyDeletions, [], TEST_CONFIG).level).toBe('warning');
  });

  it('returns critical when changed files exceed 10 or deleted lines exceed 500', () => {
    const elevenFiles = Array.from({ length: 11 }, (_, i) => ({
      filePath: `src/f${i}.ts`,
      added: 1,
      deleted: 0,
    }));
    expect(evaluateBlastRadius(elevenFiles, [], TEST_CONFIG).level).toBe('critical');

    const hugeDeletions = [{ filePath: 'src/big.ts', added: 0, deleted: 501 }];
    expect(evaluateBlastRadius(hugeDeletions, [], TEST_CONFIG).level).toBe('critical');
  });

  it('includes untracked sensitive files in the report', () => {
    const report = evaluateBlastRadius([], ['.env.local', 'dist/bundle.js'], TEST_CONFIG, 999);
    expect(report.changedFiles).toBe(1);
    expect(report.sensitiveFilesTouched).toEqual(['.env.local']);
    expect(report.level).toBe('safe');
  });
});

describe('parseNumstat (-z NUL-delimited)', () => {
  it('parses spaces, non-ASCII paths, binary files, and renames from git diff --numstat -z', () => {
    const raw =
      '5\t2\tsrc/mon fichier café.ts\0' +
      '-\t-\tassets/icône été.png\0' +
      '1\t1\t\0src/old name.ts\0src/new name.ts\0';

    expect(parseNumstat(raw)).toEqual([
      { filePath: 'src/mon fichier café.ts', added: 5, deleted: 2 },
      { filePath: 'assets/icône été.png', added: 0, deleted: 0 },
      { filePath: 'src/new name.ts', added: 1, deleted: 1 },
    ]);
  });
});

describe('globToRegExp backtracking safety', () => {
  it('handles repeated ** segments quickly without catastrophic backtracking', () => {
    const deepNonMatchingPath = `${'a/'.repeat(30)}file.txt`;
    const start = Date.now();
    const matched = matchesSensitivePath(deepNonMatchingPath, ['**/**/**/**/secret/*.env']);
    const elapsedMs = Date.now() - start;

    expect(matched).toBe(false);
    expect(elapsedMs).toBeLessThan(100);
  });
});
