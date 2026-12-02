import { readdir, readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { t } from '../i18n';
import { analyzeDocument, isSupportedRadarFile } from '../radar/analyzer';

export interface PublicPushSafetyInput {
  envIgnored: boolean;
  criticalSecretsCount: number;
}

export interface PublicPushSafetyResult {
  allowed: boolean;
  reasons: string[];
}

export type GithubCreationStrategy = 'gh-cli' | 'ide-api' | 'none';

const IGNORED_SCAN_DIRS = new Set(['node_modules', '.git', 'dist', '.next', 'build', 'coverage']);

/**
 * Evaluates whether pushing to a public GitHub repository is safe.
 * Blocks if `.env` is not ignored in `.gitignore` or if Radar detects critical secrets.
 */
export function evaluatePublicPushSafety(input: PublicPushSafetyInput): PublicPushSafetyResult {
  const reasons: string[] = [];

  if (!input.envIgnored) {
    reasons.push(t('github.safety.envNotIgnored'));
  }
  if (input.criticalSecretsCount > 0) {
    reasons.push(t('github.safety.criticalSecrets', { count: input.criticalSecretsCount }));
  }

  return {
    allowed: reasons.length === 0,
    reasons,
  };
}

/**
 * Converts a folder or user-entered name into a clean GitHub repository slug.
 */
export function normalizeRepoSlug(rawName: string): string {
  const cleaned = rawName
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');

  return cleaned.length > 0 ? cleaned.slice(0, 100) : 'my-project';
}

/**
 * Validates a GitHub repository name slug.
 */
export function isValidRepoSlug(slug: string): boolean {
  return /^[A-Za-z0-9._-]{1,100}$/.test(slug) && !slug.startsWith('.') && !slug.endsWith('.');
}

/**
 * Selects the repository creation strategy based on available authentication methods.
 */
export function selectGithubCreationStrategy(
  ghAuthenticated: boolean,
  hasIdeSession: boolean,
): GithubCreationStrategy {
  if (ghAuthenticated) {
    return 'gh-cli';
  }
  if (hasIdeSession) {
    return 'ide-api';
  }
  return 'none';
}

async function collectScannableFiles(
  dir: string,
  workspaceRoot: string,
  acc: string[],
): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORED_SCAN_DIRS.has(entry.name)) {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectScannableFiles(fullPath, workspaceRoot, acc);
    } else if (entry.isFile()) {
      const rel = path.relative(workspaceRoot, fullPath).replace(/\\/g, '/');
      if (isSupportedRadarFile(rel)) {
        acc.push(rel);
      }
    }
  }
}

/**
 * Scans all eligible workspace files with the local Radar and returns the count of critical secrets.
 */
export async function countWorkspaceCriticalSecrets(workspaceRoot: string): Promise<number> {
  const relFiles: string[] = [];
  try {
    await collectScannableFiles(workspaceRoot, workspaceRoot, relFiles);
  } catch {
    return 0;
  }

  let count = 0;
  for (const relPath of relFiles) {
    try {
      const content = await readFile(path.join(workspaceRoot, relPath), 'utf8');
      const findings = await analyzeDocument(relPath, content);
      count += findings.filter(
        (f) => f.ruleId.startsWith('secrets/') && f.severity === 'critical',
      ).length;
    } catch {
      // Skip unreadable files without crashing
    }
  }

  return count;
}
