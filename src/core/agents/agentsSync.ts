import type { DetectedWorkspaceStacks, StackId } from '../stacks/stackRegistry';
import type { RecommendedRule, TrackerLocale } from './ruleTracker';

export const VIBEGUARD_START_MARKER = '<!-- VIBEGUARD:START -->';
export const VIBEGUARD_END_MARKER = '<!-- VIBEGUARD:END -->';

export interface ProjectContext {
  projectName: string;
  stackLabels: string[];
  validationCommands: string[];
}

interface PackageJsonShape {
  name?: unknown;
  scripts?: Record<string, unknown>;
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, unknown>;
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
    const parsed = JSON.parse(packageJsonContent) as PackageJsonShape;
    const projectName =
      typeof parsed.name === 'string' && parsed.name.trim().length > 0
        ? parsed.name.trim()
        : fallbackName;

    const allDeps = new Set<string>([
      ...Object.keys(parsed.dependencies ?? {}),
      ...Object.keys(parsed.devDependencies ?? {}),
    ]);

    const stackLabels: string[] = [];
    for (const detector of STACK_DETECTORS) {
      if (allDeps.has(detector.pkg)) {
        stackLabels.push(detector.label);
      }
    }

    const scripts = parsed.scripts ?? {};
    const validationCommands: string[] = [];
    for (const key of VALIDATION_SCRIPT_KEYS) {
      if (typeof scripts[key] === 'string' && scripts[key].trim().length > 0) {
        validationCommands.push(`npm run ${key}`);
      }
    }

    return {
      projectName,
      stackLabels,
      validationCommands,
    };
  } catch {
    return {
      projectName: fallbackName,
      stackLabels: [],
      validationCommands: [],
    };
  }
}

/**
 * Builds the managed Markdown section wrapped in VIBEGUARD:START / VIBEGUARD:END markers.
 */
export function buildManagedSection(
  rules: readonly RecommendedRule[],
  locale: TrackerLocale,
  context?: ProjectContext,
  dateIso?: string,
): string {
  const dateStr = dateIso ?? new Date().toISOString().slice(0, 10);
  const lines: string[] = [VIBEGUARD_START_MARKER];

  if (locale === 'fr') {
    lines.push('## VibeGuard — Règles apprises du projet');
    lines.push('');
    lines.push(`_Dernière mise à jour : ${dateStr}_`);
  } else {
    lines.push('## VibeGuard — Learned Project Rules');
    lines.push('');
    lines.push(`_Last updated: ${dateStr}_`);
  }

  if (context && (context.stackLabels.length > 0 || context.validationCommands.length > 0)) {
    lines.push('');
    if (context.stackLabels.length > 0) {
      const label = locale === 'fr' ? 'Stack détectée' : 'Detected stack';
      lines.push(`- **${label}:** ${context.stackLabels.join(', ')}`);
    }
    if (context.validationCommands.length > 0) {
      const label = locale === 'fr' ? 'Commandes de validation' : 'Validation commands';
      const formatted = context.validationCommands.map((cmd) => `\`${cmd}\``).join(', ');
      lines.push(`- **${label}:** ${formatted}`);
    }
  }

  lines.push('');
  lines.push(
    locale === 'fr'
      ? '- **Conventional Commits :** Préfixez toujours vos messages de commit avec `feat:`, `fix:`, `refactor:`, `docs:` ou `chore:` pour alimenter automatiquement `release-please` et `CHANGELOG.md`.'
      : '- **Conventional Commits:** Always prefix commit messages with `feat:`, `fix:`, `refactor:`, `docs:`, or `chore:` so `release-please` and `CHANGELOG.md` update automatically.',
  );

  if (rules.length === 0) {
    lines.push(
      locale === 'fr'
        ? '- Aucune erreur récurrente détectée pour le moment.'
        : '- No recurring issues detected yet.',
    );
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

/**
 * Safely merges the VibeGuard managed section into an existing AGENTS.md file (or creates a new one)
 * without modifying any manual rules outside the VIBEGUARD:START/END markers.
 */
export function mergeAgentsMarkdown(
  existingContent: string | null,
  managedSection: string,
  projectContext: ProjectContext,
): string {
  if (existingContent === null) {
    return buildInitialAgentsSkeleton(managedSection, projectContext);
  }

  const normalized = existingContent.replace(/\r\n/g, '\n');
  const startIdx = normalized.indexOf(VIBEGUARD_START_MARKER);
  const endIdx = normalized.indexOf(VIBEGUARD_END_MARKER);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = normalized.slice(0, startIdx);
    const after = normalized.slice(endIdx + VIBEGUARD_END_MARKER.length);
    return `${before}${managedSection}${after}`;
  }

  if (normalized.trim().length === 0) {
    return `${managedSection}\n`;
  }

  const separator = normalized.endsWith('\n\n') ? '' : normalized.endsWith('\n') ? '\n' : '\n\n';

  return `${normalized}${separator}${managedSection}\n`;
}

/**
 * Returns true when writing `nextContent` would actually change the existing file content.
 */
export function hasSyncChanges(existingContent: string | null, nextContent: string): boolean {
  if (existingContent === null) {
    return true;
  }
  return existingContent.replace(/\r\n/g, '\n') !== nextContent.replace(/\r\n/g, '\n');
}
