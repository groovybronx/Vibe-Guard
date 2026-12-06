import { chmod, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  fileExists,
  isPathWithinDirectory,
  readBoundedWorkspaceFile,
  readFileIfExists,
  stripJsonc,
  withFileLock,
} from './fsHelpers';

describe('fsHelpers', () => {
  it('checks file existence and reads files while returning null only on ENOENT', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-fs-helpers-'));
    try {
      const existingPath = path.join(tmpDir, 'sample.txt');
      const missingPath = path.join(tmpDir, 'missing.txt');

      await writeFile(existingPath, 'hello vibeguard\n', 'utf8');

      expect(await fileExists(existingPath)).toBe(true);
      expect(await fileExists(missingPath)).toBe(false);
      expect(await readFileIfExists(existingPath)).toBe('hello vibeguard\n');
      expect(await readFileIfExists(missingPath)).toBeNull();

      // Reading a directory triggers EISDIR and must NOT be masked as null
      await expect(readFileIfExists(tmpDir)).rejects.toMatchObject({ code: 'EISDIR' });
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('strips JSONC comments and trailing commas while preserving strings and URLs', () => {
    const jsonc = [
      '{',
      '  // single-line comment',
      '  "url": "https://example.com//not-a-comment/*still-string*/",',
      '  /* multi-line',
      '     block comment */',
      '  "items": [1, 2, 3,],',
      '  "enabled": true,',
      '}',
    ].join('\n');

    const stripped = stripJsonc(jsonc);
    const parsed = JSON.parse(stripped) as {
      url: string;
      items: number[];
      enabled: boolean;
    };

    expect(parsed.url).toBe('https://example.com//not-a-comment/*still-string*/');
    expect(parsed.items).toEqual([1, 2, 3]);
    expect(parsed.enabled).toBe(true);
  });

  it('serializes overlapping withFileLock calls across staleMs and times out cleanly', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-fs-lock-'));
    try {
      const targetPath = path.join(tmpDir, 'state.json');
      const events: string[] = [];

      const first = withFileLock(
        targetPath,
        async () => {
          events.push('first:start');
          await new Promise((resolve) => setTimeout(resolve, 60));
          events.push('first:end');
          return 'one';
        },
        { staleMs: 25, retryDelayMs: 10, maxRetries: 20 },
      );

      await new Promise((resolve) => setTimeout(resolve, 5));

      const second = withFileLock(
        targetPath,
        async () => {
          events.push('second:start');
          events.push('second:end');
          return 'two';
        },
        { staleMs: 25, retryDelayMs: 10, maxRetries: 20 },
      );

      await expect(Promise.all([first, second])).resolves.toEqual(['one', 'two']);
      expect(events).toEqual(['first:start', 'first:end', 'second:start', 'second:end']);

      // Timeout case: holder never finishes within contender's retry budget
      const holder = withFileLock(
        targetPath,
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 80));
        },
        { staleMs: 500, retryDelayMs: 5, maxRetries: 2 },
      );
      await new Promise((resolve) => setTimeout(resolve, 5));
      await expect(
        withFileLock(targetPath, async () => 'never', {
          staleMs: 500,
          retryDelayMs: 5,
          maxRetries: 2,
        }),
      ).rejects.toThrow(/Timed out waiting for file lock/);
      await holder;
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates directory containment and reads bounded symlink-safe workspace files', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-fs-bounded-'));
    const outsideDir = await mkdtemp(path.join(os.tmpdir(), 'vg-fs-outside-'));
    try {
      const okFile = path.join(tmpDir, 'ok.ts');
      const bigFile = path.join(tmpDir, 'big.ts');
      const extFile = path.join(outsideDir, 'secret.ts');
      const symFile = path.join(tmpDir, 'link.ts');
      const unreadableFile = path.join(tmpDir, 'locked.ts');

      await writeFile(okFile, 'export const ok = 1;\n', 'utf8');
      await writeFile(bigFile, 'a'.repeat(100), 'utf8');
      await writeFile(extFile, 'export const secret = 42;\n', 'utf8');
      await symlink(extFile, symFile);
      await writeFile(unreadableFile, 'locked', 'utf8');
      await chmod(unreadableFile, 0o000);

      expect(await isPathWithinDirectory(okFile, tmpDir)).toBe(true);
      expect(await isPathWithinDirectory(extFile, tmpDir)).toBe(false);
      expect(await isPathWithinDirectory(symFile, tmpDir)).toBe(false);

      expect(await readBoundedWorkspaceFile(tmpDir, 'ok.ts', 50)).toBe('export const ok = 1;\n');
      expect(await readBoundedWorkspaceFile(tmpDir, '../outside.ts', 50)).toBeNull();
      expect(await readBoundedWorkspaceFile(tmpDir, 'missing.ts', 50)).toBeNull();
      expect(await readBoundedWorkspaceFile(tmpDir, 'link.ts', 50)).toBeNull();
      expect(await readBoundedWorkspaceFile(tmpDir, 'big.ts', 50)).toBeNull();
      await expect(readBoundedWorkspaceFile(tmpDir, 'locked.ts', 50)).rejects.toMatchObject({
        code: 'EACCES',
      });
    } finally {
      await chmod(path.join(tmpDir, 'locked.ts'), 0o644).catch(() => undefined);
      await rm(tmpDir, { recursive: true, force: true });
      await rm(outsideDir, { recursive: true, force: true });
    }
  });
});
