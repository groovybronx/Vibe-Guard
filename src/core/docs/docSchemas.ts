import * as path from 'node:path';
import { fileExists, isPathWithinDirectory } from '../fs/fsHelpers';

export type SchemaDocKind =
  'PRD.md' | 'plan.md' | 'ARCHITECTURE.md' | 'README.md' | 'AGENTS.md' | 'CHANGELOG.md';

export type DocContentStatus = 'missing' | 'skeleton' | 'ready';

export interface ValidateDocStructureOptions {
  hasActivePlan?: boolean;
}

interface DocSectionRule {
  id: string;
  pattern: RegExp;
}

interface DocSchemaDefinition {
  requiredSections: readonly DocSectionRule[];
  requireVibeGuardBlock?: boolean;
  requireCheckboxes?: boolean;
  checkBacklogPollution?: boolean;
}

const FENCE_OPEN_REGEX = /^\s*(`{3,}|~{3,})/;
const LEVEL_2_HEADING_REGEX = /^##\s+(.+)$/;
const HEADING_2_OR_3_REGEX = /^#{2,3}\s+(.+)$/;
const ANY_CHECKBOX_REGEX = /^\s*[-*]\s+\[[ xX]\]\s+.+$/;
const UNCHECKED_CHECKBOX_REGEX = /^\s*[-*]\s+\[\s\]\s+.+$/;
const BACKLOG_POLLUTION_HEADING_REGEX =
  /bug\s*fix|bugfix|hotfix|audit|remediation|maintenance\s*backlog|\bpr\s*#?\d+|review\s*feedback|tech(?:nical)?\s*debt|changelog|patch\s*log/i;

const DOC_SCHEMAS: Record<SchemaDocKind, DocSchemaDefinition> = {
  'PRD.md': {
    requiredSections: [
      {
        id: 'problem-or-vision',
        pattern:
          /problem|probl[eè]me|vision|value|valeur|context|contexte|goal|objectif|overview|purpose|why|pourquoi/i,
      },
      {
        id: 'requirements-or-scope',
        pattern:
          /requirement|exigence|scope|p[eé]rim[eè]tre|feature|fonctionnalit|user\s*journey|parcours|mvp|acceptance|crit[eè]re|specification|\bspec\b|milestone|jalon|roadmap/i,
      },
    ],
    checkBacklogPollution: true,
  },
  'plan.md': {
    requiredSections: [
      {
        id: 'goal',
        pattern:
          /goal|objectif|context|contexte|problem|probl[eè]me|summary|r[eé]sum[eé]|overview|scope|p[eé]rim[eè]tre/i,
      },
      {
        id: 'changes',
        pattern:
          /change|modification|task|t[aâ]che|step|[eé]tape|checklist|execution|ex[eé]cution|plan|implementation|impl[eé]mentation|lot|phase|workstream|chantier|proposed|deliverable/i,
      },
      {
        id: 'verification',
        pattern:
          /verification|v[eé]rification|verify|test|validation|acceptance|gate|check|quality|qualit[eé]/i,
      },
    ],
    requireCheckboxes: true,
  },
  'ARCHITECTURE.md': {
    requiredSections: [
      {
        id: 'stack-or-principles',
        pattern:
          /principle|principe|stack|tech|technolog|overview|vue\s*d'ensemble|decision|d[eé]cision|constraint|contrainte|boundary|fronti[eè]re/i,
      },
      {
        id: 'modules-or-layout',
        pattern:
          /module|layout|structure|component|composant|directory|arborescence|layer|couche|folder|dossier|package|architecture/i,
      },
      {
        id: 'flows-or-testing',
        pattern:
          /flow|flux|data|donn[eé]e|sequence|lifecycle|cycle|test|testing|strat[eé]gie|strategy|pipeline|runtime|security|s[eé]curit[eé]/i,
      },
    ],
  },
  'README.md': {
    requiredSections: [
      {
        id: 'overview-or-features',
        pattern:
          /why|pourquoi|feature|fonctionnalit|overview|about|[àa]\s*propos|what|architecture|intro|summary|r[eé]sum[eé]/i,
      },
      {
        id: 'install-or-usage',
        pattern:
          /install|quick\s*start|getting\s*started|d[eé]marrage|usage|utilisation|setup|config|prerequisite|pr[eé]requis|run|lancer|start/i,
      },
    ],
  },
  'AGENTS.md': {
    requiredSections: [
      {
        id: 'rules-or-boundaries',
        pattern:
          /mission|rule|r[eè]gle|architecture|boundar|fronti[eè]re|constraint|contrainte|convention|quality|qualit[eé]|workflow|discipline|guideline|stack|verification|v[eé]rification/i,
      },
    ],
    requireVibeGuardBlock: true,
  },
  'CHANGELOG.md': {
    requiredSections: [],
  },
};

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

const MAX_PATH_CANDIDATES = 50;

/**
 * Strips fenced Markdown code blocks (``` or ~~~) while preserving outer lines.
 */
export function stripFencedCodeBlocks(markdown: string): string[] {
  const result: string[] = [];
  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLength = 0;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (activeFenceChar !== null) {
      const closingRegex = new RegExp(`^${activeFenceChar}{${activeFenceLength},}\\s*$`);
      if (closingRegex.test(trimmed)) {
        activeFenceChar = null;
        activeFenceLength = 0;
      }
      continue;
    }

    const fenceMatch = FENCE_OPEN_REGEX.exec(rawLine);
    if (fenceMatch?.[1]) {
      const marker = fenceMatch[1];
      activeFenceChar = marker[0] === '~' ? '~' : '`';
      activeFenceLength = marker.length;
      continue;
    }

    result.push(rawLine);
  }

  return result;
}

/**
 * Evaluates whether a documentation file is missing, a bare skeleton, or meaningfully populated.
 */
export function evaluateDocContentStatus(content: string | null): DocContentStatus {
  if (content === null) {
    return 'missing';
  }

  const meaningfulLines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) => line.length > 0 && !/^(?:#+\s*)?(?:TODO|TBD|WIP|\.\.\.|<!--.*-->)$/i.test(line),
    );

  const totalChars = meaningfulLines.join('').replace(/\s+/g, '').length;
  if (meaningfulLines.length < 3 || totalChars < 40) {
    return 'skeleton';
  }
  return 'ready';
}

function hasBacklogPollution(lines: readonly string[], hasActivePlan: boolean): boolean {
  let currentHeading = '';
  let headingIsBacklog = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const headingMatch = HEADING_2_OR_3_REGEX.exec(trimmed);
    if (headingMatch?.[1]) {
      currentHeading = headingMatch[1].trim();
      headingIsBacklog = BACKLOG_POLLUTION_HEADING_REGEX.test(currentHeading);
      continue;
    }

    if (hasActivePlan && UNCHECKED_CHECKBOX_REGEX.test(rawLine)) {
      return true;
    }

    if (headingIsBacklog && ANY_CHECKBOX_REGEX.test(rawLine)) {
      return true;
    }
  }

  return false;
}

/**
 * Validates the structural completeness and role boundaries of a canonical documentation file
 * when its content status is `ready`.
 */
export function validateDocStructure(
  fileName: SchemaDocKind,
  content: string | null,
  options?: ValidateDocStructureOptions,
): string[] {
  if (content === null || evaluateDocContentStatus(content) !== 'ready') {
    return [];
  }

  const schema = DOC_SCHEMAS[fileName];
  if (fileName === 'CHANGELOG.md') {
    return [];
  }

  const lines = stripFencedCodeBlocks(content);
  const level2Headings: string[] = [];
  for (const rawLine of lines) {
    const match = LEVEL_2_HEADING_REGEX.exec(rawLine.trim());
    if (match?.[1]) {
      level2Headings.push(match[1].trim());
    }
  }

  if (level2Headings.length === 0) {
    return ['missing-section-headings'];
  }

  const warnings: string[] = [];
  for (const rule of schema.requiredSections) {
    const found = level2Headings.some((heading) => rule.pattern.test(heading));
    if (!found) {
      warnings.push(`missing-section:${rule.id}`);
    }
  }

  if (
    schema.requireVibeGuardBlock &&
    (!content.includes('<!-- VIBEGUARD:START -->') || !content.includes('<!-- VIBEGUARD:END -->'))
  ) {
    warnings.push('missing-vibeguard-block');
  }

  if (schema.requireCheckboxes && !lines.some((line) => ANY_CHECKBOX_REGEX.test(line))) {
    warnings.push('plan-missing-checkboxes');
  }

  if (schema.checkBacklogPollution && hasBacklogPollution(lines, options?.hasActivePlan === true)) {
    warnings.push('prd-backlog-pollution');
  }

  return warnings;
}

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
  }
  const titleMatch = /^(\S+)\s+["'(]/.exec(target);
  if (titleMatch?.[1]) {
    target = titleMatch[1];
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
    target.startsWith('#') ||
    /^(?:https?|mailto|file|ui|vscode|data):/i.test(target) ||
    /[<>{}*?$]/.test(target)
  ) {
    return null;
  }
  if (hasGeneratedBuildSegment(target)) {
    return null;
  }
  return target;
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
    /^docs\/plan\/\d{4}/.test(token)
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
    const withoutLinks = line.replace(/!?\[[^\]]*\]\(([^)]+)\)/g, (_full, rawTarget: string) => {
      const cleaned = cleanMarkdownLinkTarget(rawTarget);
      if (cleaned !== null) {
        addCandidate(cleaned);
      }
      return ' ';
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

  const docDir = path.dirname(path.resolve(workspaceRoot, docRelPath));
  const results = await Promise.all(
    candidates.map(async (ref): Promise<string | null> => {
      const baseDir = ref.startsWith('./') || ref.startsWith('../') ? docDir : workspaceRoot;
      const resolved = path.resolve(baseDir, ref);
      if (!(await isPathWithinDirectory(resolved, workspaceRoot))) {
        return `broken-path-ref:${ref}`;
      }
      const exists = await fileExists(resolved);
      return exists ? null : `broken-path-ref:${ref}`;
    }),
  );

  return results.filter((item): item is string => item !== null);
}

/**
 * Formats structural documentation warnings into a concise single-line summary.
 */
export function formatDocStructureWarnings(
  entries: ReadonlyArray<{ file: string; warnings: readonly string[] }>,
  maxItems = 6,
): string | null {
  const nonEmpty = entries.filter((entry) => entry.warnings.length > 0);
  if (nonEmpty.length === 0) {
    return null;
  }

  const parts: string[] = [];
  let shownCount = 0;
  let totalCount = 0;

  for (const entry of nonEmpty) {
    totalCount += entry.warnings.length;
  }

  for (const entry of nonEmpty) {
    if (shownCount >= maxItems) {
      break;
    }
    const remaining = maxItems - shownCount;
    const slice = entry.warnings.slice(0, remaining);
    shownCount += slice.length;
    parts.push(`${entry.file} [${slice.join(', ')}]`);
  }

  const omitted = totalCount - shownCount;
  if (omitted > 0) {
    parts.push(`+${omitted} more`);
  }

  return parts.join('; ');
}
