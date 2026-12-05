import { writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { readFileIfExists } from '../fs/fsHelpers';

const REQUIRED_ENV_ENTRIES = ['.env', '.env.*'] as const;

const EXACT_ENV_PATTERNS = new Set(['.env', '/.env', '**/.env']);
const DOT_ENV_STAR_PATTERNS = new Set(['.env.*', '/.env.*', '**/.env.*']);
const BROAD_ENV_STAR_PATTERNS = new Set(['.env*', '/.env*', '**/.env*', '*.env']);

const EXACT_ENV_NEGATIONS = new Set(['!.env', '!/.env', '!**/.env']);
const DOT_ENV_STAR_NEGATIONS = new Set(['!.env.*', '!/.env.*', '!**/.env.*']);
const BROAD_ENV_NEGATIONS = new Set(['!.env*', '!/.env*', '!**/.env*', '!*.env']);

export interface GitignoreUpdateResult {
  nextContent: string;
  addedEntries: string[];
  changed: boolean;
}

export interface ProtectEnvResult {
  created: boolean;
  addedEntries: string[];
  changed: boolean;
}

/**
 * Evaluates effective `.env` and `.env.*` ignore coverage in a `.gitignore` file
 * following Git's top-to-bottom rule precedence (including `!` negations).
 */
export function evaluateEnvIgnoreCoverage(gitignoreContent: string): {
  coversBaseEnv: boolean;
  coversEnvVariants: boolean;
} {
  let coversBaseEnv = false;
  let coversEnvVariants = false;

  for (const rawLine of gitignoreContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) {
      continue;
    }

    if (BROAD_ENV_STAR_PATTERNS.has(line)) {
      coversBaseEnv = true;
      coversEnvVariants = true;
    } else if (EXACT_ENV_PATTERNS.has(line)) {
      coversBaseEnv = true;
    } else if (DOT_ENV_STAR_PATTERNS.has(line)) {
      coversEnvVariants = true;
    } else if (BROAD_ENV_NEGATIONS.has(line)) {
      coversBaseEnv = false;
      coversEnvVariants = false;
    } else if (EXACT_ENV_NEGATIONS.has(line)) {
      coversBaseEnv = false;
    } else if (DOT_ENV_STAR_NEGATIONS.has(line)) {
      coversEnvVariants = false;
    }
  }

  return { coversBaseEnv, coversEnvVariants };
}

/**
 * Purely computes the updated `.gitignore` content by appending missing `.env` / `.env.*`
 * entries without overwriting existing rules or introducing duplicates (even when `.env*`
 * already covers both, or when an earlier rule was negated with `!.env`).
 */
export function computeUpdatedGitignore(existingContent: string | null): GitignoreUpdateResult {
  if (existingContent === null) {
    const nextContent = `# Environment secrets\n${REQUIRED_ENV_ENTRIES.join('\n')}\n`;
    return {
      nextContent,
      addedEntries: [...REQUIRED_ENV_ENTRIES],
      changed: true,
    };
  }

  const coverage = evaluateEnvIgnoreCoverage(existingContent);
  const missing: string[] = [];
  if (!coverage.coversBaseEnv) {
    missing.push('.env');
  }
  if (!coverage.coversEnvVariants) {
    missing.push('.env.*');
  }

  if (missing.length === 0) {
    return {
      nextContent: existingContent,
      addedEntries: [],
      changed: false,
    };
  }

  const needsLeadingNewline = existingContent.length > 0 && !existingContent.endsWith('\n');
  const separator = needsLeadingNewline ? '\n' : '';
  const nextContent = `${existingContent}${separator}${missing.join('\n')}\n`;

  return {
    nextContent,
    addedEntries: missing,
    changed: true,
  };
}

/**
 * Ensures `.env` and `.env.*` are present in `<workspaceRoot>/.gitignore`.
 * Creates `.gitignore` if absent, or appends missing entries safely.
 * Rethrows non-ENOENT read errors so unreadable `.gitignore` files are never overwritten.
 */
export async function protectEnvInGitignore(workspaceRoot: string): Promise<ProtectEnvResult> {
  const gitignorePath = path.join(workspaceRoot, '.gitignore');
  const existingContent = await readFileIfExists(gitignorePath);
  const created = existingContent === null;

  const { nextContent, addedEntries, changed } = computeUpdatedGitignore(existingContent);
  if (changed) {
    await writeFile(gitignorePath, nextContent, 'utf8');
  }

  return {
    created,
    addedEntries,
    changed,
  };
}
