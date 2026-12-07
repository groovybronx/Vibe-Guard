import { describe, expect, it } from 'vitest';
import { STACK_PROFILES } from '../stacks/stackRegistry';
import {
  buildManagedSection,
  buildPolyglotProjectContext,
  detectProjectContextFromPackageJson,
  extractExistingLearnedRules,
  hasSyncChanges,
  mergeAgentsMarkdown,
  mergeLearnedRules,
  VIBEGUARD_END_MARKER,
  VIBEGUARD_START_MARKER,
} from './agentsSync';
import type { RecommendedRule } from './ruleTracker';

const SAMPLE_RULES: RecommendedRule[] = [
  {
    id: 'radar:permissive-cors',
    category: 'radar',
    count: 3,
    text: "Never configure wildcard CORS (origin: '*'); restrict allowed origins explicitly.",
  },
];

describe('agentsSync', () => {
  it('creates a new AGENTS.md skeleton when file does not exist', () => {
    const context = detectProjectContextFromPackageJson(
      JSON.stringify({
        name: 'demo-app',
        scripts: { typecheck: 'tsc --noEmit', test: 'vitest run' },
        dependencies: { react: '^19.0.0' },
        devDependencies: { typescript: '^5.0.0', vitest: '^3.0.0' },
      }),
    );

    const section = buildManagedSection(SAMPLE_RULES, context, '2026-12-03');
    const merged = mergeAgentsMarkdown(null, section, context);

    expect(merged).toContain('# AGENTS.md — demo-app');
    expect(merged).toContain('`npm run typecheck`, `npm run test`');
    expect(merged).toContain(VIBEGUARD_START_MARKER);
    expect(merged).toContain('Conventional Commits');
    expect(merged).toContain('`feat:`, `fix:`');
    expect(merged).toContain('Never configure wildcard CORS');
    expect(merged).toContain(VIBEGUARD_END_MARKER);
  });

  it('updates only the managed block while preserving manual rules before and after', () => {
    const existing = [
      '# Team Rules',
      '',
      '- Always write concise docstrings.',
      '',
      VIBEGUARD_START_MARKER,
      '## Old VibeGuard Section',
      '- Old rule',
      VIBEGUARD_END_MARKER,
      '',
      '## Manual Footer',
      '- Do not touch production DB.',
      '',
    ].join('\n');

    const context = detectProjectContextFromPackageJson(null, 'demo-app');
    const section = buildManagedSection(SAMPLE_RULES, context, '2026-12-03');
    const merged = mergeAgentsMarkdown(existing, section, context);

    expect(merged).toContain('# Team Rules\n\n- Always write concise docstrings.');
    expect(merged).toContain('## Manual Footer\n- Do not touch production DB.');
    expect(merged).not.toContain('Old rule');
    expect(merged).toContain('VibeGuard — Learned Project Rules');
    expect(merged).toContain('Conventional Commits');
    expect(merged).toContain('_(x3)_');
  });

  it('appends the managed block at the end when markers are absent without modifying existing lines', () => {
    const existing = '# Custom AGENTS.md\n\n- Keep functions small.';
    const context = detectProjectContextFromPackageJson(null, 'demo-app');
    const section = buildManagedSection(SAMPLE_RULES, context, '2026-12-03');
    const merged = mergeAgentsMarkdown(existing, section, context);

    expect(merged.startsWith('# Custom AGENTS.md\n\n- Keep functions small.\n\n')).toBe(true);
    expect(merged).toContain(VIBEGUARD_START_MARKER);
    expect(merged).toContain(VIBEGUARD_END_MARKER);
  });

  it('detects whether sync produces changes via hasSyncChanges', () => {
    const context = detectProjectContextFromPackageJson(null, 'demo-app');
    const section = buildManagedSection(SAMPLE_RULES, context, '2026-12-03');
    const generated = mergeAgentsMarkdown(null, section, context);

    expect(hasSyncChanges(null, generated)).toBe(true);
    expect(hasSyncChanges(generated, generated)).toBe(false);
    expect(hasSyncChanges(`${generated}\n# extra`, generated)).toBe(true);
  });

  it('builds polyglot project context for non-Node and mixed workspaces', () => {
    const pythonOnly = buildPolyglotProjectContext(
      { primary: STACK_PROFILES.python, all: [STACK_PROFILES.python], isPolyglot: false },
      null,
      'fastapi-service',
    );
    expect(pythonOnly.projectName).toBe('fastapi-service');
    expect(pythonOnly.stackLabels).toEqual(['Python']);
    expect(pythonOnly.validationCommands).toEqual(['ruff check .', 'pytest']);

    const mixed = buildPolyglotProjectContext(
      {
        primary: STACK_PROFILES.node,
        all: [STACK_PROFILES.node, STACK_PROFILES.go],
        isPolyglot: true,
      },
      JSON.stringify({
        name: 'hybrid-app',
        scripts: { typecheck: 'tsc --noEmit', test: 'vitest run' },
        dependencies: { next: '^15.0.0' },
      }),
      'fallback',
    );
    expect(mixed.projectName).toBe('hybrid-app');
    expect(mixed.stackLabels).toEqual(['Next.js', 'Go']);
    expect(mixed.validationCommands).toEqual([
      'npm run typecheck',
      'npm run test',
      'go vet ./...',
      'go test ./...',
    ]);
  });

  it('distinguishes missing package.json from malformed or non-object JSON', () => {
    const missing = detectProjectContextFromPackageJson(null, 'demo-app');
    expect(missing.parseError).toBeUndefined();

    const malformed = detectProjectContextFromPackageJson('{not-valid-json', 'demo-app');
    expect(malformed.projectName).toBe('demo-app');
    expect(malformed.parseError).toBeDefined();

    const arrayRoot = detectProjectContextFromPackageJson('["not", "an", "object"]', 'demo-app');
    expect(arrayRoot.projectName).toBe('demo-app');
    expect(arrayRoot.parseError).toContain('JSON object');

    const stringRoot = detectProjectContextFromPackageJson('"hello"', 'demo-app');
    expect(stringRoot.parseError).toContain('JSON object');
  });

  it('preserves CRLF line endings when updating an existing CRLF AGENTS.md', () => {
    const existingCrlf = [
      '# Team Rules',
      '',
      VIBEGUARD_START_MARKER,
      '## Old Section',
      VIBEGUARD_END_MARKER,
      '',
    ].join('\r\n');

    const context = detectProjectContextFromPackageJson(null, 'demo-app');
    const section = buildManagedSection(SAMPLE_RULES, context, '2026-12-04');
    const merged = mergeAgentsMarkdown(existingCrlf, section, context);

    expect(merged).toContain('\r\n');
    expect(merged.replace(/\r\n/g, '')).not.toContain('\n');
    expect(merged).toContain('Never configure wildcard CORS');
  });

  it('ignores managed date-stamp-only differences in hasSyncChanges', () => {
    const context = detectProjectContextFromPackageJson(null, 'demo-app');

    const day1 = mergeAgentsMarkdown(
      null,
      buildManagedSection(SAMPLE_RULES, context, '2026-12-03'),
      context,
    );
    const day2 = mergeAgentsMarkdown(
      day1,
      buildManagedSection(SAMPLE_RULES, context, '2026-12-04'),
      context,
    );
    expect(hasSyncChanges(day1, day2)).toBe(false);

    const changedRules = mergeAgentsMarkdown(
      day1,
      buildManagedSection([], context, '2026-12-04'),
      context,
    );
    expect(hasSyncChanges(day1, changedRules)).toBe(true);
  });

  it('extracts and merges learned rules while keeping historical max counts', () => {
    const context = detectProjectContextFromPackageJson(null, 'demo-app');
    const initialDoc = mergeAgentsMarkdown(
      null,
      buildManagedSection(
        [
          ...SAMPLE_RULES,
          {
            id: 'radar:secrets-public-env',
            category: 'radar',
            count: 5,
            text: 'Never expose secret credentials via public client prefixes.',
          },
        ],
        context,
        '2026-12-03',
      ),
      context,
    );

    const extracted = extractExistingLearnedRules(initialDoc);
    expect(extracted).toHaveLength(2);
    expect(extracted[0]?.count).toBe(3);

    const merged = mergeLearnedRules(extracted, [
      {
        id: 'radar:secrets-public-env',
        category: 'radar',
        count: 2,
        text: 'Never expose secret credentials via public client prefixes.',
      },
      {
        id: 'radar:cost-loops',
        category: 'radar',
        count: 4,
        text: 'Always declare complete dependency arrays in React useEffect hooks.',
      },
    ]);

    expect(merged).toHaveLength(3);
    expect(merged.find((r) => r.text.includes('public client prefixes'))?.count).toBe(5);
    expect(merged.find((r) => r.text.includes('useEffect'))?.count).toBe(4);
  });

  it('preserves content when an orphan VIBEGUARD:START marker has no matching END marker', () => {
    const broken = `# Custom Rules\n\n${VIBEGUARD_START_MARKER}\n- Manual note kept intact.`;
    const context = detectProjectContextFromPackageJson(null, 'demo-app');
    const section = buildManagedSection([], context, '2026-12-04');
    const merged = mergeAgentsMarkdown(broken, section, context);

    expect(merged).toContain('- Manual note kept intact.');
    expect(merged).toContain(VIBEGUARD_END_MARKER);
    expect(extractExistingLearnedRules(broken)).toEqual([]);
  });
});
