import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileExists, readFileIfExists, stripJsonc } from './fsHelpers';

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
});
