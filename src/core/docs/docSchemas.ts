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
  checkRefactorCleanup?: boolean;
}

const FENCE_OPEN_REGEX = /^\s*(`{3,}|~{3,})/;
const LEVEL_2_HEADING_REGEX = /^##\s+(.+)$/;
const HEADING_2_OR_3_REGEX = /^#{2,3}\s+(.+)$/;
const ANY_CHECKBOX_REGEX = /^\s*[-*]\s+\[[ xX]\]\s+.+$/;
const UNCHECKED_CHECKBOX_REGEX = /^\s*[-*]\s+\[\s\]\s+.+$/;
const PLACEHOLDER_LINE_REGEX = /^(?:#+\s*)?(?:TODO|TBD|WIP|\.{3})$/i;
const BACKLOG_POLLUTION_HEADING_REGEX =
  /bug\s*fix|bugfix|hotfix|(?:code|security|qa)\s*audit|audit\s*(?:remediation|fix|fixes|finding|findings|backlog)|remediation|maintenance\s*backlog|\bpr\s*#?\d+|review\s*feedback|tech(?:nical)?\s*debt|changelog|patch\s*log/i;
const REFACTOR_INTENT_REGEX =
  /\b(refactor|refactoring|replace|replacing|decommission|decommissioning|remove|removing|deprecate|deprecating|migrate|migrating|slim-down|cleanup|remplacer|supprimer|migrer)\b/i;
const PLAN_CLEANUP_HEADING_REGEX = /cleanup|deletion|removal|decommission|nettoyage|suppression/i;
const PLAN_NO_DELETIONS_REGEX =
  /(?:\b(?:cleanup|deletions?|removals?)\s*[:-]\s*(?:none|n\/a|0|aucune?)\b|\bno\s+deletions?\b)/i;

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
    checkRefactorCleanup: true,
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
 * Strips single-line and multi-line HTML comments (`<!-- ... -->`) in linear time
 * without regular expressions so multi-line comment blocks are handled safely.
 */
function stripHtmlComments(input: string): string {
  let out = '';
  let cursor = 0;
  while (cursor < input.length) {
    const start = input.indexOf('<!--', cursor);
    if (start === -1) {
      out += input.slice(cursor);
      break;
    }
    out += input.slice(cursor, start);
    const end = input.indexOf('-->', start + 4);
    if (end === -1) {
      break;
    }
    cursor = end + 3;
  }
  return out;
}

/**
 * Evaluates whether a documentation file is missing, a bare skeleton, or meaningfully populated.
 */
export function evaluateDocContentStatus(content: string | null): DocContentStatus {
  if (content === null) {
    return 'missing';
  }

  const meaningfulLines = stripHtmlComments(content)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !PLACEHOLDER_LINE_REGEX.test(line));

  const totalChars = meaningfulLines.join('').replace(/\s+/g, '').length;
  if (meaningfulLines.length < 3 || totalChars < 40) {
    return 'skeleton';
  }
  return 'ready';
}

function hasBacklogPollution(lines: readonly string[], hasActivePlan: boolean): boolean {
  let headingIsBacklog = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const headingMatch = HEADING_2_OR_3_REGEX.exec(trimmed);
    if (headingMatch?.[1]) {
      headingIsBacklog = BACKLOG_POLLUTION_HEADING_REGEX.test(headingMatch[1].trim());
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

function hasMissingRefactorCleanup(lines: readonly string[]): boolean {
  let hasRefactorIntent = false;
  let inGoalSection = false;
  let hasCleanupMarker = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (
      trimmed.includes('[DELETE]') ||
      /\[delete\]/i.test(trimmed) ||
      PLAN_NO_DELETIONS_REGEX.test(trimmed)
    ) {
      hasCleanupMarker = true;
    }

    if (/^\*\*Type:\*\*/i.test(trimmed) && /\brefactor\b/i.test(trimmed)) {
      hasRefactorIntent = true;
    }

    if (/^#\s+/.test(trimmed) && REFACTOR_INTENT_REGEX.test(trimmed)) {
      hasRefactorIntent = true;
    }

    const headingMatch = HEADING_2_OR_3_REGEX.exec(trimmed);
    if (headingMatch?.[1]) {
      const headingText = headingMatch[1].trim();
      if (PLAN_CLEANUP_HEADING_REGEX.test(headingText)) {
        hasCleanupMarker = true;
      }
      if (REFACTOR_INTENT_REGEX.test(headingText)) {
        hasRefactorIntent = true;
      }
      inGoalSection = /^(?:goal|objectif|overview|scope|summary|r[eé]sum[eé])/i.test(headingText);
      continue;
    }

    if (inGoalSection && REFACTOR_INTENT_REGEX.test(trimmed)) {
      hasRefactorIntent = true;
    }
  }

  return hasRefactorIntent && !hasCleanupMarker;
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
  const strippedContent = lines.join('\n');
  const level2Headings: string[] = [];
  for (const rawLine of lines) {
    const match = LEVEL_2_HEADING_REGEX.exec(rawLine.trim());
    if (match?.[1]) {
      level2Headings.push(match[1].trim());
    }
  }

  const warnings: string[] = [];
  if (level2Headings.length === 0) {
    warnings.push('missing-section-headings');
  } else {
    for (const rule of schema.requiredSections) {
      const found = level2Headings.some((heading) => rule.pattern.test(heading));
      if (!found) {
        warnings.push(`missing-section:${rule.id}`);
      }
    }
  }

  if (
    schema.requireVibeGuardBlock &&
    (!strippedContent.includes('<!-- VIBEGUARD:START -->') ||
      !strippedContent.includes('<!-- VIBEGUARD:END -->'))
  ) {
    warnings.push('missing-vibeguard-block');
  }

  if (schema.requireCheckboxes && !lines.some((line) => ANY_CHECKBOX_REGEX.test(line))) {
    warnings.push('plan-missing-checkboxes');
  }

  if (schema.checkBacklogPollution && hasBacklogPollution(lines, options?.hasActivePlan === true)) {
    warnings.push('prd-backlog-pollution');
  }

  if (schema.checkRefactorCleanup && hasMissingRefactorCleanup(lines)) {
    warnings.push('plan-missing-cleanup-section');
  }

  return warnings;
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
