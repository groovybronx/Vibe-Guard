import { readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

const REQUIRED_ENV_ENTRIES = ['.env', '.env.*'] as const;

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
 * Purely computes the updated `.gitignore` content by appending missing `.env` / `.env.*`
 * entries without overwriting existing rules or introducing duplicates.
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

  const existingLines = new Set(existingContent.split(/\r?\n/).map((line) => line.trim()));
  const missing = REQUIRED_ENV_ENTRIES.filter((entry) => !existingLines.has(entry));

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
    addedEntries: [...missing],
    changed: true,
  };
}

/**
 * Ensures `.env` and `.env.*` are present in `<workspaceRoot>/.gitignore`.
 * Creates `.gitignore` if absent, or appends missing entries safely.
 */
export async function protectEnvInGitignore(workspaceRoot: string): Promise<ProtectEnvResult> {
  const gitignorePath = path.join(workspaceRoot, '.gitignore');
  let existingContent: string | null = null;
  let created = false;

  try {
    existingContent = await readFile(gitignorePath, 'utf8');
  } catch {
    existingContent = null;
    created = true;
  }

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
