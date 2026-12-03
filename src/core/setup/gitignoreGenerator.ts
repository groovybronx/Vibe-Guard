import { readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import type { StackProfile } from '../stacks/stackRegistry';
import { computeUpdatedGitignore } from './envGuard';

export interface GitignoreFetchOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface PolyglotGitignoreResult {
  nextContent: string;
  changed: boolean;
  templatesUsed: string[];
  usedOfflineFallback: boolean;
  warnings: string[];
}

export interface WritePolyglotGitignoreResult extends PolyglotGitignoreResult {
  created: boolean;
  filePath: string;
}

/**
 * Fetches an official `.gitignore` template from the GitHub REST API.
 * Throws an explicit error on non-2xx responses or invalid payloads.
 */
export async function fetchGithubGitignoreTemplate(
  templateName: string,
  options?: GitignoreFetchOptions,
): Promise<string> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 5_000;
  const url = `https://api.github.com/gitignore/templates/${encodeURIComponent(templateName)}`;

  const response = await fetchFn(url, {
    method: 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'VibeGuard-Extension',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`GitHub gitignore API returned HTTP ${response.status} for ${templateName}`);
  }

  const payload = (await response.json()) as { source?: unknown };
  if (typeof payload.source !== 'string' || payload.source.trim().length === 0) {
    throw new Error(`Invalid gitignore template payload for ${templateName}`);
  }

  return payload.source;
}

/**
 * Builds an updated `.gitignore` combining:
 * 1. Existing user rules (preserved untouched)
 * 2. Mandatory `.env` / `.env.*` secret protection
 * 3. Official GitHub `.gitignore` templates for all detected stacks (with explicit offline fallback)
 */
export async function buildPolyglotGitignore(
  stacks: readonly StackProfile[],
  existingContent: string | null,
  options?: GitignoreFetchOptions,
): Promise<PolyglotGitignoreResult> {
  const envPass = computeUpdatedGitignore(existingContent);
  let current = envPass.nextContent;
  let changed = envPass.changed;

  const existingLines = new Set(current.split(/\r?\n/).map((line) => line.trim()));
  const templatesUsed: string[] = [];
  const warnings: string[] = [];
  let usedOfflineFallback = false;

  const seenTemplates = new Set<string>();
  const appendedSections: string[] = [];

  for (const stack of stacks) {
    const templateName = stack.githubGitignoreTemplate;
    let candidateLines: string[] = [];
    let sectionHeader = `# ${stack.displayName}`;

    if (templateName && !seenTemplates.has(templateName)) {
      seenTemplates.add(templateName);
      try {
        const source = await fetchGithubGitignoreTemplate(templateName, options);
        templatesUsed.push(templateName);
        sectionHeader = `# ${stack.displayName} (GitHub ${templateName} template)`;
        candidateLines = source.split(/\r?\n/);
      } catch (error: unknown) {
        usedOfflineFallback = true;
        warnings.push(
          `Offline fallback for ${templateName} .gitignore template: ${error instanceof Error ? error.message : String(error)}`,
        );
        candidateLines = [...stack.fallbackGitignoreEntries];
      }
    } else if (!templateName) {
      candidateLines = [...stack.fallbackGitignoreEntries];
    }

    const linesToAdd: string[] = [];
    for (const rawLine of candidateLines) {
      const trimmed = rawLine.trim();
      if (trimmed.length === 0 || trimmed.startsWith('#')) {
        continue;
      }
      if (!existingLines.has(trimmed)) {
        existingLines.add(trimmed);
        linesToAdd.push(trimmed);
      }
    }

    if (linesToAdd.length > 0) {
      appendedSections.push(`${sectionHeader}\n${linesToAdd.join('\n')}`);
    }
  }

  if (appendedSections.length > 0) {
    const needsNewline = current.length > 0 && !current.endsWith('\n');
    const separator = needsNewline ? '\n\n' : current.endsWith('\n\n') ? '' : '\n';
    current = `${current}${separator}${appendedSections.join('\n\n')}\n`;
    changed = true;
  }

  return {
    nextContent: current,
    changed,
    templatesUsed,
    usedOfflineFallback,
    warnings,
  };
}

/**
 * Reads, updates, and writes `<workspaceRoot>/.gitignore` for all detected stacks.
 */
export async function writePolyglotGitignore(
  workspaceRoot: string,
  stacks: readonly StackProfile[],
  options?: GitignoreFetchOptions,
): Promise<WritePolyglotGitignoreResult> {
  const filePath = path.join(workspaceRoot, '.gitignore');
  let existingContent: string | null = null;
  let created = false;

  try {
    existingContent = await readFile(filePath, 'utf8');
  } catch {
    existingContent = null;
    created = true;
  }

  const result = await buildPolyglotGitignore(stacks, existingContent, options);
  if (result.changed) {
    await writeFile(filePath, result.nextContent, 'utf8');
  }

  return {
    ...result,
    created,
    filePath,
  };
}
