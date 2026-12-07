import type { DetectedWorkspaceStacks, StackId } from '../stacks/stackRegistry';
import type { RecommendedRule } from './ruleTracker';

export const VIBEGUARD_START_MARKER = '<!-- VIBEGUARD:START -->';
export const VIBEGUARD_END_MARKER = '<!-- VIBEGUARD:END -->';

export interface ProjectContext {
  projectName: string;
  stackLabels: string[];
  validationCommands: string[];
  parseError?: string;
}

type JsonPrimitiveOrObject = string | number | boolean | null | undefined | object;

interface PackageJsonShape {
  name?: JsonPrimitiveOrObject;
  scripts?: Record<string, JsonPrimitiveOrObject>;
  dependencies?: Record<string, JsonPrimitiveOrObject>;
  devDependencies?: Record<string, JsonPrimitiveOrObject>;
}

function isPlainRecord(
  value: JsonPrimitiveOrObject,
): value is Record<string, JsonPrimitiveOrObject> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const STACK_DETECTORS: ReadonlyArray<{ pkg: string; label: string }> = [
  { pkg: 'next', label: 'Next.js' },
  { pkg: 'react', label: 'React' },
  { pkg: 'vue', label: 'Vue' },
  { pkg: 'svelte', label: 'Svelte' },
  { pkg: 'typescript', label: 'TypeScript' },
  { pkg: 'vite', label: 'Vite' },
  { pkg: 'express', label: 'Express' },
  { pkg: 'fastify', label: 'Fastify' },
  { pkg: 'hono', label: 'Hono' },
  { pkg: 'prisma', label: 'Prisma' },
  { pkg: 'drizzle-orm', label: 'Drizzle ORM' },
  { pkg: 'vitest', label: 'Vitest' },
  { pkg: 'jest', label: 'Jest' },
  { pkg: 'vscode', label: 'VS Code Extension' },
];

const VALIDATION_SCRIPT_KEYS = ['typecheck', 'lint', 'test', 'build'] as const;

const STACK_VALIDATION_COMMANDS: Record<StackId, readonly string[]> = {
  node: [],
  python: ['ruff check .', 'pytest'],
  go: ['go vet ./...', 'go test ./...'],
  rust: ['cargo clippy', 'cargo test'],
  php: ['composer test'],
  dart: ['dart analyze', 'dart test'],
  dotnet: ['dotnet build', 'dotnet test'],
  java: ['./mvnw test'],
  generic: [],
};

/**
 * Builds a polyglot ProjectContext by combining detected workspace stacks
 * with package.json metadata when present.
 */
export function buildPolyglotProjectContext(
  stacks: DetectedWorkspaceStacks,
  packageJsonContent: string | null,
  fallbackName: string = 'Project',
): ProjectContext {
  const nodeContext = detectProjectContextFromPackageJson(packageJsonContent, fallbackName);
  const stackLabels = [...nodeContext.stackLabels];
  const validationCommands = [...nodeContext.validationCommands];
  const seenCommands = new Set<string>(validationCommands);

  for (const stack of stacks.all) {
    if (stack.id === 'generic') {
      continue;
    }
    if (stack.id !== 'node' || nodeContext.stackLabels.length === 0) {
      if (!stackLabels.includes(stack.displayName)) {
        stackLabels.push(stack.displayName);
      }
    }
    for (const cmd of STACK_VALIDATION_COMMANDS[stack.id]) {
      if (!seenCommands.has(cmd)) {
        seenCommands.add(cmd);
        validationCommands.push(cmd);
      }
    }
  }

  return {
    projectName: nodeContext.projectName,
    stackLabels,
    validationCommands,
    ...(nodeContext.parseError ? { parseError: nodeContext.parseError } : {}),
  };
}

/**
 * Extracts project name, detected stack labels, and validation commands from package.json content.
 */
export function detectProjectContextFromPackageJson(
  packageJsonContent: string | null,
  fallbackName: string = 'Project',
): ProjectContext {
  if (!packageJsonContent) {
    return {
      projectName: fallbackName,
      stackLabels: [],
      validationCommands: [],
    };
  }

  try {
    const parsed = JSON.parse(packageJsonContent) as JsonPrimitiveOrObject;
    if (!isPlainRecord(parsed)) {
      return {
        projectName: fallbackName,
        stackLabels: [],
        validationCommands: [],
        parseError: 'package.json root must be a JSON object',
      };
    }

    const pkg = parsed as PackageJsonShape;
    const projectName =
      typeof pkg.name === 'string' && pkg.name.trim().length > 0 ? pkg.name.trim() : fallbackName;

    const depsObj = isPlainRecord(pkg.dependencies) ? pkg.dependencies : {};
    const devDepsObj = isPlainRecord(pkg.devDependencies) ? pkg.devDependencies : {};
    const allDeps = new Set<string>([...Object.keys(depsObj), ...Object.keys(devDepsObj)]);

    const stackLabels: string[] = [];
    for (const detector of STACK_DETECTORS) {
      if (allDeps.has(detector.pkg)) {
        stackLabels.push(detector.label);
      }
    }

    const scripts = isPlainRecord(pkg.scripts) ? pkg.scripts : {};
    const validationCommands: string[] = [];
    for (const key of VALIDATION_SCRIPT_KEYS) {
      const scriptValue = scripts[key];
      if (typeof scriptValue === 'string' && scriptValue.trim().length > 0) {
        validationCommands.push(`npm run ${key}`);
      }
    }

    return {
      projectName,
      stackLabels,
      validationCommands,
    };
  } catch (error) {
    return {
      projectName: fallbackName,
      stackLabels: [],
      validationCommands: [],
      parseError: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Builds the managed Markdown section wrapped in VIBEGUARD:START / VIBEGUARD:END markers.
 */
export function buildManagedSection(
  rules: readonly RecommendedRule[],
  context?: ProjectContext,
  dateIso?: string,
): string {
  const dateStr = dateIso ?? new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    VIBEGUARD_START_MARKER,
    '## VibeGuard — Learned Project Rules',
    '',
    `_Last updated: ${dateStr}_`,
  ];

  if (context && (context.stackLabels.length > 0 || context.validationCommands.length > 0)) {
    lines.push('');
    if (context.stackLabels.length > 0) {
      lines.push(`- **Detected stack:** ${context.stackLabels.join(', ')}`);
    }
    if (context.validationCommands.length > 0) {
      const formatted = context.validationCommands.map((cmd) => `\`${cmd}\``).join(', ');
      lines.push(`- **Validation commands:** ${formatted}`);
    }
  }

  lines.push('');
  lines.push(
    '- **Conventional Commits:** Always prefix commit messages with `feat:`, `fix:`, `refactor:`, `docs:`, or `chore:` so `release-please` and `CHANGELOG.md` update automatically.',
  );

  if (rules.length === 0) {
    lines.push('- No recurring issues detected yet.');
  } else {
    for (const rule of rules) {
      lines.push(`- ${rule.text} _(x${rule.count})_`);
    }
  }

  lines.push(VIBEGUARD_END_MARKER);
  return lines.join('\n');
}

function buildInitialAgentsSkeleton(
  managedSection: string,
  projectContext: ProjectContext,
): string {
  const lines: string[] = [`# AGENTS.md — ${projectContext.projectName}`, ''];

  if (projectContext.stackLabels.length > 0 || projectContext.validationCommands.length > 0) {
    lines.push('## Project Context');
    lines.push('');
    if (projectContext.stackLabels.length > 0) {
      lines.push(`- **Stack:** ${projectContext.stackLabels.join(', ')}`);
    }
    if (projectContext.validationCommands.length > 0) {
      const cmds = projectContext.validationCommands.map((cmd) => `\`${cmd}\``).join(', ');
      lines.push(`- **Validation:** ${cmds}`);
    }
    lines.push('');
  }

  lines.push(managedSection);
  lines.push('');
  return lines.join('\n');
}

const MANAGED_DATE_LINE_REGEX = /^_(?:Last updated:|Dernière mise à jour :) \d{4}-\d{2}-\d{2}_$/gm;

/**
 * Safely merges the VibeGuard managed section into an existing AGENTS.md file (or creates a new one)
 * without modifying any manual rules outside the VIBEGUARD:START/END markers,
 * while preserving the existing file's line-ending convention (LF or CRLF).
 */
export function mergeAgentsMarkdown(
  existingContent: string | null,
  managedSection: string,
  projectContext: ProjectContext,
): string {
  if (existingContent === null) {
    return buildInitialAgentsSkeleton(managedSection, projectContext);
  }

  const useCrlf = existingContent.includes('\r\n');
  const normalized = existingContent.replace(/\r\n/g, '\n');
  const normalizedManaged = managedSection.replace(/\r\n/g, '\n');
  const startIdx = normalized.indexOf(VIBEGUARD_START_MARKER);
  const endIdx = normalized.indexOf(VIBEGUARD_END_MARKER);

  let merged: string;
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = normalized.slice(0, startIdx);
    const after = normalized.slice(endIdx + VIBEGUARD_END_MARKER.length);
    merged = `${before}${normalizedManaged}${after}`;
  } else if (normalized.trim().length === 0) {
    merged = `${normalizedManaged}\n`;
  } else {
    const separator = normalized.endsWith('\n\n') ? '' : normalized.endsWith('\n') ? '\n' : '\n\n';
    merged = `${normalized}${separator}${normalizedManaged}\n`;
  }

  return useCrlf ? merged.replace(/\n/g, '\r\n') : merged;
}

function normalizeForChangeComparison(content: string): string {
  return content.replace(/\r\n/g, '\n').replace(MANAGED_DATE_LINE_REGEX, '_DATE_STAMP_');
}

/**
 * Returns true when writing `nextContent` would actually change meaningful file content
 * (ignoring line-ending differences and daily managed date-stamp churn).
 */
export function hasSyncChanges(existingContent: string | null, nextContent: string): boolean {
  if (existingContent === null) {
    return true;
  }
  return (
    normalizeForChangeComparison(existingContent) !== normalizeForChangeComparison(nextContent)
  );
}

const LEARNED_RULE_LINE_RE = /^- (.+?) _\(x(\d+)\)_$/;

/**
 * Extracts previously synced learned rules and their occurrence counts from an existing
 * AGENTS.md managed block so subsequent syncs preserve historical counts.
 */
export function extractExistingLearnedRules(existingAgents: string | null): RecommendedRule[] {
  if (!existingAgents) {
    return [];
  }
  const startIdx = existingAgents.indexOf(VIBEGUARD_START_MARKER);
  const endIdx = existingAgents.indexOf(VIBEGUARD_END_MARKER);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return [];
  }
  const managedSlice = existingAgents.slice(startIdx + VIBEGUARD_START_MARKER.length, endIdx);
  const rules: RecommendedRule[] = [];
  for (const rawLine of managedSlice.split(/\r?\n/)) {
    const match = LEARNED_RULE_LINE_RE.exec(rawLine.trim());
    if (!match) {
      continue;
    }
    const text = match[1].trim();
    const count = Number.parseInt(match[2], 10);
    rules.push({
      id: `existing:${rules.length}`,
      category: 'radar',
      count: Number.isFinite(count) && count > 0 ? count : 1,
      text,
    });
  }
  return rules;
}

/**
 * Merges previously synced learned rules with newly derived Radar recommendations,
 * preserving existing entries and keeping the highest occurrence count per rule text.
 */
export function mergeLearnedRules(
  existingRules: readonly RecommendedRule[],
  recommendedRules: readonly RecommendedRule[],
): RecommendedRule[] {
  const merged = new Map<string, RecommendedRule>();
  for (const rule of existingRules) {
    merged.set(rule.text, rule);
  }
  for (const rule of recommendedRules) {
    const prev = merged.get(rule.text);
    if (prev) {
      merged.set(rule.text, {
        ...rule,
        count: Math.max(prev.count, rule.count),
      });
    } else {
      merged.set(rule.text, rule);
    }
  }
  return Array.from(merged.values());
}
