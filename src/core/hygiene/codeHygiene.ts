import { readdir } from 'node:fs/promises';
import * as path from 'node:path';
import { readBoundedWorkspaceFile } from '../fs/fsHelpers';
import { IGNORED_SEGMENTS } from '../git/blastRadius';

export const DEFAULT_OVERSIZED_FILE_LINES = 500;
const DEFAULT_MAX_FILES_SCANNED = 500;
const DEFAULT_MAX_FILE_BYTES = 512 * 1024;

const HYGIENE_IGNORED_DIRS: ReadonlySet<string> = new Set([
  ...IGNORED_SEGMENTS,
  '.venv',
  'venv',
  '__pycache__',
  'target',
  'out',
  'vendor',
  '.turbo',
  '.nuxt',
  '.svelte-kit',
  '.cache',
  '.idea',
  '.vscode',
  'fixtures',
  'generated',
  '__generated__',
]);

const SOURCE_CODE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.cs',
  '.rb',
  '.php',
  '.swift',
  '.c',
  '.cc',
  '.cpp',
  '.h',
  '.hpp',
  '.vue',
  '.svelte',
  '.dart',
  '.scala',
]);

const SKIPPABLE_WALK_ERROR_CODES = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM']);

interface NodeFsError {
  code?: string;
}

export interface OversizedFileFinding {
  filePath: string;
  lineCount: number;
}

export interface CodeHygieneReport {
  oversizedFiles: OversizedFileFinding[];
  scannedFiles: number;
  truncated: boolean;
  thresholdLines: number;
}

export interface InspectCodeHygieneOptions {
  maxLines?: number;
  maxFilesScanned?: number;
  maxFileBytes?: number;
}

/**
 * Returns true if the relative path is a non-test, non-generated polyglot source code file
 * eligible for oversized-file hygiene checks.
 */
export function isSourceCodeFile(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').replace(/^\.\//, '').trim();
  if (normalized.length === 0) {
    return false;
  }

  const segments = normalized.split('/');
  if (segments.some((seg) => HYGIENE_IGNORED_DIRS.has(seg))) {
    return false;
  }

  const baseName = path.posix.basename(normalized).toLowerCase();
  if (
    baseName.endsWith('.d.ts') ||
    baseName.endsWith('.d.mts') ||
    baseName.endsWith('.d.cts') ||
    baseName.includes('.min.') ||
    baseName.includes('.bundle.') ||
    /\.(test|spec)\.[^.]+$/.test(baseName) ||
    baseName.endsWith('_test.go') ||
    /^test_.*\.py$/.test(baseName) ||
    baseName.endsWith('_test.py')
  ) {
    return false;
  }

  const ext = path.posix.extname(baseName);
  return SOURCE_CODE_EXTENSIONS.has(ext);
}

/**
 * Counts source lines, treating a single trailing newline as part of the last line.
 */
export function countSourceLines(content: string): number {
  if (content.length === 0) {
    return 0;
  }
  const normalized = content.endsWith('\r\n')
    ? content.slice(0, -2)
    : content.endsWith('\n')
      ? content.slice(0, -1)
      : content;
  if (normalized.length === 0) {
    return 1;
  }
  return normalized.split(/\r?\n/).length;
}

/**
 * Scans workspace source files in a bounded, deterministic walk and reports files exceeding `maxLines`.
 */
export async function inspectWorkspaceCodeHygiene(
  workspaceRoot: string,
  options?: InspectCodeHygieneOptions,
): Promise<CodeHygieneReport> {
  const maxLines = options?.maxLines ?? DEFAULT_OVERSIZED_FILE_LINES;
  const maxFilesScanned = options?.maxFilesScanned ?? DEFAULT_MAX_FILES_SCANNED;
  const maxFileBytes = options?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;

  const oversizedFiles: OversizedFileFinding[] = [];
  let scannedFiles = 0;
  let truncated = false;

  async function walk(dir: string): Promise<void> {
    if (truncated) {
      return;
    }

    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      const code = (error as NodeFsError).code;
      if (code && SKIPPABLE_WALK_ERROR_CODES.has(code)) {
        if (code === 'EACCES' || code === 'EPERM') {
          process.stderr.write(
            `[VibeGuard Hygiene] Skipping unreadable directory (${code}): ${dir}\n`,
          );
        }
        return;
      }
      throw error;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (scannedFiles >= maxFilesScanned) {
        truncated = true;
        return;
      }
      if (entry.isSymbolicLink() || HYGIENE_IGNORED_DIRS.has(entry.name)) {
        continue;
      }

      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
        if (truncated) {
          return;
        }
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      const relPath = path.relative(workspaceRoot, fullPath).replace(/\\/g, '/');
      if (!isSourceCodeFile(relPath)) {
        continue;
      }

      let content: string | null = null;
      try {
        content = await readBoundedWorkspaceFile(workspaceRoot, relPath, maxFileBytes);
      } catch (error) {
        const code = (error as NodeFsError).code;
        if (code && SKIPPABLE_WALK_ERROR_CODES.has(code)) {
          if (code === 'EACCES' || code === 'EPERM') {
            process.stderr.write(
              `[VibeGuard Hygiene] Skipping unreadable file (${code}): ${relPath}\n`,
            );
          }
          continue;
        }
        throw error;
      }

      if (content === null) {
        continue;
      }

      scannedFiles += 1;
      const lineCount = countSourceLines(content);
      if (lineCount > maxLines) {
        oversizedFiles.push({ filePath: relPath, lineCount });
      }
    }
  }

  await walk(workspaceRoot);

  oversizedFiles.sort((a, b) => {
    if (b.lineCount !== a.lineCount) {
      return b.lineCount - a.lineCount;
    }
    return a.filePath.localeCompare(b.filePath);
  });

  return {
    oversizedFiles,
    scannedFiles,
    truncated,
    thresholdLines: maxLines,
  };
}

/**
 * Formats oversized file findings into a concise single-line summary.
 */
export function formatOversizedFilesSummary(
  files: readonly OversizedFileFinding[],
  maxItems = 3,
): string | null {
  if (files.length === 0) {
    return null;
  }

  const shown = files.slice(0, maxItems).map((f) => `${f.filePath} (${f.lineCount} LOC)`);
  const remaining = files.length - shown.length;
  if (remaining > 0) {
    return `${shown.join(', ')} (+${remaining} more)`;
  }
  return shown.join(', ');
}
