import * as path from 'node:path';
import { fileExists, resolveCanonicalPath } from '../fs/fsHelpers';
import { stripFencedCodeBlocks } from './docSchemas';

const KNOWN_WORKSPACE_ROOTS = new Set([
  'src',
  'app',
  'lib',
  'pkg',
  'cmd',
  'internal',
  'packages',
  'plugin',
  'plugins',
  'scripts',
  'docs',
  'tests',
  'test',
  'fixtures',
  '.github',
  '.vscode',
]);

const RECOGNIZED_FILE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs',
  '.md',
  '.json',
  '.yml',
  '.yaml',
  '.toml',
  '.html',
  '.css',
  '.sql',
]);

const NON_PATH_PREFIXES = new Set([
  'text',
  'application',
  'image',
  'audio',
  'video',
  'font',
  'node',
  'v1',
  'v2',
]);

const GENERATED_BUILD_SEGMENTS = new Set([
  'dist',
  'build',
  '.next',
  'out',
  'target',
  'coverage',
  'node_modules',
]);

const MAX_PATH_CANDIDATES = 200;

function hasGeneratedBuildSegment(candidate: string): boolean {
  const segments = candidate
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return segments.some((seg) => GENERATED_BUILD_SEGMENTS.has(seg));
}

function cleanMarkdownLinkTarget(rawTarget: string): string | null {
  let target = rawTarget.trim();
  if (target.startsWith('<') && target.endsWith('>')) {
    target = target.slice(1, -1).trim();
  } else {
    target = target.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '').trim();
  }

  const hashIdx = target.indexOf('#');
  if (hashIdx !== -1) {
    target = target.slice(0, hashIdx);
  }
  const queryIdx = target.indexOf('?');
  if (queryIdx !== -1) {
    target = target.slice(0, queryIdx);
  }
  target = target.trim();

  if (
    target.length === 0 ||
    target === '/' ||
    target.startsWith('#') ||
    target.startsWith('//') ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target) ||
    /[<>{}*?$]/.test(target)
  ) {
    return null;
  }

  try {
    target = decodeURIComponent(target).trim();
  } catch {
    return null;
  }

  if (target.length === 0 || target === '/' || hasGeneratedBuildSegment(target)) {
    return null;
  }
  return target;
}

function extractMarkdownLinksAndStrip(line: string, onTarget: (rawTarget: string) => void): string {
  let result = '';
  let i = 0;

  while (i < line.length) {
    const isImage = line[i] === '!' && line[i + 1] === '[';
    if (line[i] === '[' || isImage) {
      const openBracket = isImage ? i + 1 : i;
      let closeBracket = -1;
      for (let j = openBracket + 1; j < line.length; j += 1) {
        if (line[j] === '\\') {
          j += 1;
          continue;
        }
        if (line[j] === ']') {
          closeBracket = j;
          break;
        }
      }

      if (closeBracket !== -1 && line[closeBracket + 1] === '(') {
        let depth = 1;
        let k = closeBracket + 2;
        while (k < line.length && depth > 0) {
          if (line[k] === '\\') {
            k += 2;
            continue;
          }
          if (line[k] === '(') {
            depth += 1;
          } else if (line[k] === ')') {
            depth -= 1;
          }
          k += 1;
        }

        if (depth === 0) {
          const rawTarget = line.slice(closeBracket + 2, k - 1);
          onTarget(rawTarget);
          result += ' ';
          i = k;
          continue;
        }
      }
    }

    result += line[i] ?? '';
    i += 1;
  }

  return result;
}

function isValidInlinePathCandidate(rawToken: string): boolean {
  const token = rawToken.trim();
  if (!token.includes('/') || /\s/.test(token)) {
    return false;
  }
  if (/["':*?<>\{\}\[\]|;&]/.test(token) || token.includes('...')) {
    return false;
  }
  if (
    token.startsWith('/') ||
    token.startsWith('~') ||
    token.startsWith('@') ||
    token.startsWith('-') ||
    token.startsWith('.env') ||
    token.startsWith('http') ||
    token.startsWith('refs/') ||
    token.startsWith('origin/') ||
    token.startsWith('feat/') ||
    token.startsWith('fix/') ||
    token.startsWith('refactor/') ||
    token.startsWith('chore/') ||
    token.startsWith('path/to/') ||
    /YYYY|XXXX/i.test(token)
  ) {
    return false;
  }
  if (hasGeneratedBuildSegment(token)) {
    return false;
  }

  if (token.startsWith('./') || token.startsWith('../')) {
    return true;
  }

  const normalized = token.replace(/^\.\//, '');
  const segments = normalized.split('/').filter((s) => s.length > 0);
  const firstSegment = segments[0] ?? '';
  if (KNOWN_WORKSPACE_ROOTS.has(firstSegment)) {
    return true;
  }

  if (segments.length >= 2 && !NON_PATH_PREFIXES.has(firstSegment.toLowerCase())) {
    const ext = path.posix.extname(normalized).toLowerCase();
    return RECOGNIZED_FILE_EXTENSIONS.has(ext);
  }

  return false;
}

/**
 * Extracts explicit relative Markdown link targets and inline code workspace paths
 * outside fenced code blocks, excluding URLs, placeholders, globs, and build artifacts.
 */
export function extractWorkspacePathCandidates(content: string): string[] {
  const lines = stripFencedCodeBlocks(content);
  const seen = new Set<string>();
  const candidates: string[] = [];

  const addCandidate = (value: string): void => {
    if (!seen.has(value) && candidates.length < MAX_PATH_CANDIDATES) {
      seen.add(value);
      candidates.push(value);
    }
  };

  for (const line of lines) {
    const withoutLinks = extractMarkdownLinksAndStrip(line, (rawTarget) => {
      const cleaned = cleanMarkdownLinkTarget(rawTarget);
      if (cleaned !== null) {
        addCandidate(cleaned);
      }
    });

    const inlineCodeRegex = /`([^`\n]+)`/g;
    let match: RegExpExecArray | null;
    while ((match = inlineCodeRegex.exec(withoutLinks)) !== null) {
      const token = match[1]?.trim() ?? '';
      if (isValidInlinePathCandidate(token)) {
        addCandidate(token);
      }
    }
  }

  return candidates;
}

interface FsErrorWithCode {
  code?: string;
  message?: string;
}

/**
 * Checks extracted workspace path references from a documentation file and returns
 * `broken-path-ref:<path>` warnings for missing files/directories or traversal attempts.
 */
export async function findBrokenDocPathRefs(
  workspaceRoot: string,
  docRelPath: string,
  content: string,
): Promise<string[]> {
  const candidates = extractWorkspacePathCandidates(content);
  if (candidates.length === 0) {
    return [];
  }

  const canonRoot = await resolveCanonicalPath(workspaceRoot);
  const docDir = path.dirname(path.resolve(workspaceRoot, docRelPath));

  const results = await Promise.all(
    candidates.map(async (ref): Promise<string | null> => {
      try {
        const resolved = ref.startsWith('/')
          ? path.resolve(workspaceRoot, ref.replace(/^\/+/, ''))
          : ref.startsWith('./') || ref.startsWith('../')
            ? path.resolve(docDir, ref)
            : path.resolve(workspaceRoot, ref);

        const canonCandidate = await resolveCanonicalPath(resolved);
        if (canonCandidate !== canonRoot) {
          const rel = path.relative(canonRoot, canonCandidate);
          if (rel.length === 0 || rel.startsWith('..') || path.isAbsolute(rel)) {
            return `broken-path-ref:${ref}`;
          }
        }

        const exists = await fileExists(resolved);
        return exists ? null : `broken-path-ref:${ref}`;
      } catch (error) {
        const fsErr = error as FsErrorWithCode;
        if (
          fsErr.code === 'ENOENT' ||
          fsErr.code === 'ENOTDIR' ||
          fsErr.code === 'ENAMETOOLONG' ||
          fsErr.code === 'ELOOP'
        ) {
          return `broken-path-ref:${ref}`;
        }
        const msg = error instanceof Error ? error.message : String(error);
        process.stderr.write(`[VibeGuard] Skipped unreadable doc path ref "${ref}": ${msg}\n`);
        return null;
      }
    }),
  );

  return results.filter((item): item is string => item !== null);
}
