import * as path from 'node:path';
import type { BlastRadiusLevel, BlastRadiusReport, VibeGuardConfig } from '../types';
import type { GitClient } from './gitClient';

export const IGNORED_SEGMENTS: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  'dist',
  '.next',
  'build',
  'coverage',
]);

export const LOCKFILE_NAMES: ReadonlySet<string> = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'Cargo.lock',
  'poetry.lock',
]);

export interface DiffStatEntry {
  filePath: string;
  added: number;
  deleted: number;
}

/**
 * Normalizes a file path to forward slashes and strips leading `./`.
 */
export function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Returns true if the path belongs to an ignored directory or is a lockfile.
 */
export function isIgnoredPath(filePath: string): boolean {
  const normalized = normalizePath(filePath);
  if (normalized.length === 0) {
    return true;
  }

  const segments = normalized.split('/');
  for (const segment of segments) {
    if (IGNORED_SEGMENTS.has(segment)) {
      return true;
    }
  }

  const baseName = path.posix.basename(normalized);
  return LOCKFILE_NAMES.has(baseName);
}

/**
 * Converts a glob pattern (supporting `**`, `*`, `?`) into a RegExp.
 */
export function globToRegExp(glob: string): RegExp {
  const normalizedGlob = normalizePath(glob);
  let regexStr = '^';
  let i = 0;

  while (i < normalizedGlob.length) {
    const ch = normalizedGlob[i];
    if (ch === '*') {
      if (normalizedGlob[i + 1] === '*') {
        if (normalizedGlob[i + 2] === '/') {
          regexStr += '(?:.*/)?';
          i += 3;
          continue;
        }
        regexStr += '.*';
        i += 2;
        continue;
      }
      regexStr += '[^/]*';
      i += 1;
      continue;
    }

    if (ch === '?') {
      regexStr += '[^/]';
      i += 1;
      continue;
    }

    if (/[.+^${}()|[\]\\]/.test(ch)) {
      regexStr += `\\${ch}`;
    } else {
      regexStr += ch;
    }
    i += 1;
  }

  regexStr += '$';
  return new RegExp(regexStr);
}

/**
 * Checks whether a file path matches any configured sensitive glob pattern.
 */
export function matchesSensitivePath(filePath: string, patterns: readonly string[]): boolean {
  const normalized = normalizePath(filePath);
  if (normalized.length === 0) {
    return false;
  }

  for (const pattern of patterns) {
    if (globToRegExp(pattern).test(normalized)) {
      return true;
    }
  }
  return false;
}

/**
 * Parses `git diff --numstat` output into structured entries.
 * Binary files (`-\t-\t<path>`) are recorded with 0 added/deleted lines.
 */
export function parseNumstat(numstatOutput: string): DiffStatEntry[] {
  if (numstatOutput.trim().length === 0) {
    return [];
  }

  const entries: DiffStatEntry[] = [];
  for (const line of numstatOutput.split(/\r?\n/)) {
    if (line.trim().length === 0) {
      continue;
    }
    const parts = line.split('\t');
    if (parts.length < 3) {
      continue;
    }

    const [addedStr, deletedStr, ...pathParts] = parts;
    const filePath = normalizePath(pathParts.join('\t'));
    const added = addedStr === '-' ? 0 : Number.parseInt(addedStr, 10) || 0;
    const deleted = deletedStr === '-' ? 0 : Number.parseInt(deletedStr, 10) || 0;

    entries.push({ filePath, added, deleted });
  }

  return entries;
}

/**
 * Computes the Blast Radius severity level from file and deleted-line counts.
 */
export function computeBlastRadiusLevel(
  changedFiles: number,
  deletedLines: number,
  config: VibeGuardConfig,
): BlastRadiusLevel {
  const { warnFiles, criticalFiles, warnDeletedLines, criticalDeletedLines } = config.blastRadius;

  if (changedFiles > criticalFiles || deletedLines > criticalDeletedLines) {
    return 'critical';
  }
  if (changedFiles > warnFiles || deletedLines > warnDeletedLines) {
    return 'warning';
  }
  return 'safe';
}

/**
 * Evaluates a complete BlastRadiusReport from diff entries and untracked files.
 * Pure function with no IDE or filesystem side effects.
 */
export function evaluateBlastRadius(
  entries: readonly DiffStatEntry[],
  untrackedFiles: readonly string[],
  config: VibeGuardConfig,
  now = Date.now(),
): BlastRadiusReport {
  const seenFiles = new Set<string>();
  const sensitiveSet = new Set<string>();
  let addedLines = 0;
  let deletedLines = 0;

  for (const entry of entries) {
    const normalized = normalizePath(entry.filePath);
    if (isIgnoredPath(normalized)) {
      continue;
    }
    seenFiles.add(normalized);
    addedLines += entry.added;
    deletedLines += entry.deleted;
    if (matchesSensitivePath(normalized, config.sensitivePaths)) {
      sensitiveSet.add(normalized);
    }
  }

  for (const rawFile of untrackedFiles) {
    const normalized = normalizePath(rawFile);
    if (isIgnoredPath(normalized) || seenFiles.has(normalized)) {
      continue;
    }
    seenFiles.add(normalized);
    if (matchesSensitivePath(normalized, config.sensitivePaths)) {
      sensitiveSet.add(normalized);
    }
  }

  const changedFiles = seenFiles.size;
  const level = computeBlastRadiusLevel(changedFiles, deletedLines, config);

  return {
    level,
    changedFiles,
    addedLines,
    deletedLines,
    sensitiveFilesTouched: Array.from(sensitiveSet).sort(),
    timestamp: now,
  };
}

/**
 * Runs a full Blast Radius analysis against the workspace Git repository.
 */
export async function analyzeBlastRadius(
  gitClient: GitClient,
  config: VibeGuardConfig,
): Promise<BlastRadiusReport> {
  const [numstatOutput, untrackedFiles] = await Promise.all([
    gitClient.getNumstatDiff(),
    gitClient.getUntrackedFiles(),
  ]);

  const entries = parseNumstat(numstatOutput);
  return evaluateBlastRadius(entries, untrackedFiles, config);
}
