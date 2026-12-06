import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  evaluateDocContentStatus,
  inspectWorkspaceDocHealth,
  parsePrdProgress,
  validateDocStructure,
} from './docHealth';
import { extractWorkspacePathCandidates, findBrokenDocPathRefs } from './docPathRefs';

describe('docHealth', () => {
  it('parses PRD.md milestones, completion percentage, and next pending task', () => {
    const md = [
      '# PRD',
      '',
      '### Milestone 1 — Setup',
      '- [x] Init repo',
      '- [X] Add CI',
      '',
      '### Milestone 2 — Core',
      '- [ ] Build auth',
      '- [ ] Add billing',
      '',
      '### Empty section',
      'Some notes without checkboxes.',
    ].join('\n');

    const progress = parsePrdProgress(md);
    expect(progress.total).toBe(4);
    expect(progress.done).toBe(2);
    expect(progress.percent).toBe(50);
    expect(progress.nextTask).toBe('Build auth');
    expect(progress.milestones).toHaveLength(2);
    expect(progress.milestones[0]).toEqual({
      title: 'Milestone 1 — Setup',
      total: 2,
      done: 2,
      nextPendingTask: null,
    });
    expect(progress.milestones[1]).toEqual({
      title: 'Milestone 2 — Core',
      total: 2,
      done: 0,
      nextPendingTask: 'Build auth',
    });
  });

  it('evaluates doc content status as missing, skeleton, or ready', () => {
    expect(evaluateDocContentStatus(null)).toBe('missing');
    expect(evaluateDocContentStatus('# Title\nTODO\n')).toBe('skeleton');
    expect(
      evaluateDocContentStatus(
        '# Title\n<!--\nMulti-line comment with plenty of text that must not count as prose\n-->\nWIP\n',
      ),
    ).toBe('skeleton');
    expect(
      evaluateDocContentStatus(
        '# Architecture\n\nThis service uses Node.js and PostgreSQL.\n\n## Modules\n- API layer\n- Core domain\n',
      ),
    ).toBe('ready');
  });

  it('detects empty-folder, needs-kickoff, needs-setup, in-progress, and ready-for-release phases', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-dochealth-'));
    try {
      const emptyHealth = await inspectWorkspaceDocHealth(tmpDir);
      expect(emptyHealth.phase).toBe('empty-folder');

      await writeFile(path.join(tmpDir, 'package.json'), '{"name":"demo"}', 'utf8');
      const kickoffHealth = await inspectWorkspaceDocHealth(tmpDir);
      expect(kickoffHealth.phase).toBe('needs-kickoff');

      await writeFile(
        path.join(tmpDir, 'PRD.md'),
        '# Demo PRD\n\n## MVP\n- [x] Init\n- [ ] Build feature\n\nLong enough description for ready status.\n',
        'utf8',
      );
      const setupHealth = await inspectWorkspaceDocHealth(tmpDir);
      expect(setupHealth.phase).toBe('needs-setup');

      execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir });
      await writeFile(path.join(tmpDir, '.editorconfig'), 'root = true\n', 'utf8');
      await writeFile(path.join(tmpDir, 'lefthook.yml'), 'pre-commit:\n', 'utf8');

      const inProgressHealth = await inspectWorkspaceDocHealth(tmpDir);
      expect(inProgressHealth.phase).toBe('in-progress');
      expect(inProgressHealth.prdProgress.nextTask).toBe('Build feature');

      await writeFile(
        path.join(tmpDir, 'PRD.md'),
        '# Demo PRD\n\n## MVP\n- [x] Init\n- [x] Build feature\n\nLong enough description for ready status.\n',
        'utf8',
      );
      const releaseHealth = await inspectWorkspaceDocHealth(tmpDir);
      expect(releaseHealth.phase).toBe('ready-for-release');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('prioritizes docs/plan/*/plan.md over PRD.md and falls back cleanly', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-dochealth-plan-'));
    try {
      execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir });
      await writeFile(path.join(tmpDir, '.editorconfig'), 'root = true\n', 'utf8');
      await writeFile(path.join(tmpDir, 'lefthook.yml'), 'pre-commit:\n', 'utf8');
      await writeFile(
        path.join(tmpDir, 'PRD.md'),
        '# Demo PRD\n\n## Vision\n- [x] Legacy item\n\nDetailed product framing text here.\n',
        'utf8',
      );

      const fallbackHealth = await inspectWorkspaceDocHealth(tmpDir);
      expect(fallbackHealth.activePlanPath).toBeNull();
      expect(fallbackHealth.prdProgress.done).toBe(1);
      expect(fallbackHealth.phase).toBe('ready-for-release');

      await mkdir(path.join(tmpDir, 'docs', 'plan', '20261201-mvp'), { recursive: true });
      await writeFile(
        path.join(tmpDir, 'docs', 'plan', '20261201-mvp', 'plan.md'),
        '# Plan — MVP\n\n## Checklist\n- [x] Done step\n',
        'utf8',
      );

      await mkdir(path.join(tmpDir, 'docs', 'plan', '20261204-auth'), { recursive: true });
      await writeFile(
        path.join(tmpDir, 'docs', 'plan', '20261204-auth', 'plan.md'),
        '# Plan — Auth\n\n## Checklist\n- [x] Add schema\n- [ ] Add middleware\n',
        'utf8',
      );

      const activePlanHealth = await inspectWorkspaceDocHealth(tmpDir);
      expect(activePlanHealth.activePlanPath).toBe('docs/plan/20261204-auth/plan.md');
      expect(activePlanHealth.prdProgress.total).toBe(2);
      expect(activePlanHealth.prdProgress.done).toBe(1);
      expect(activePlanHealth.prdProgress.nextTask).toBe('Add middleware');
      expect(activePlanHealth.phase).toBe('in-progress');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('ignores headings and checkboxes inside fenced code blocks', () => {
    const md = [
      '# PRD',
      '',
      '## Real Milestone',
      '- [x] Real done task',
      '',
      '```markdown',
      '## Fake Milestone Inside Backticks',
      '- [ ] Fake pending task',
      '```',
      '',
      '~~~md',
      '### Fake Milestone Inside Tildes',
      '- [ ] Another fake task',
      '~~~',
      '',
      '- [ ] Real pending task',
    ].join('\n');

    const progress = parsePrdProgress(md);
    expect(progress.total).toBe(2);
    expect(progress.done).toBe(1);
    expect(progress.nextTask).toBe('Real pending task');
    expect(progress.milestones).toHaveLength(1);
    expect(progress.milestones[0]?.title).toBe('Real Milestone');

    expect(
      validateDocStructure(
        'PRD.md',
        '# PRD\n\nLong enough description line one.\n```md\n## Fake heading inside code\n```\nLine four here.\n',
      ),
    ).toEqual(['missing-section-headings']);
  });

  it('sorts YYYYMMDD-* plan directories ahead of undated folders', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-dochealth-order-'));
    try {
      execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir });
      await writeFile(path.join(tmpDir, '.editorconfig'), 'root = true\n', 'utf8');
      await writeFile(path.join(tmpDir, 'lefthook.yml'), 'pre-commit:\n', 'utf8');
      await writeFile(
        path.join(tmpDir, 'PRD.md'),
        [
          '# Demo PRD',
          '',
          '## 1. Vision & Problem',
          'Detailed product framing text here.',
          '',
          '## 2. Scope & Requirements',
          '- REQ-01: Core capability.',
        ].join('\n'),
        'utf8',
      );

      await mkdir(path.join(tmpDir, 'docs', 'plan', 'zzz-scratch'), { recursive: true });
      await writeFile(
        path.join(tmpDir, 'docs', 'plan', 'zzz-scratch', 'plan.md'),
        '# Scratch\n\n## Notes\n- [ ] Scratch item\n',
        'utf8',
      );

      await mkdir(path.join(tmpDir, 'docs', 'plan', '20261204-real-plan'), { recursive: true });
      await writeFile(
        path.join(tmpDir, 'docs', 'plan', '20261204-real-plan', 'plan.md'),
        [
          '# Real Plan',
          '',
          '## Goal',
          'Deliver real task cleanly.',
          '',
          '## Proposed Changes',
          '- [ ] Real task',
          '',
          '## Verification',
          '- `npm test`',
        ].join('\n'),
        'utf8',
      );

      const health = await inspectWorkspaceDocHealth(tmpDir);
      expect(health.activePlanPath).toBe('docs/plan/20261204-real-plan/plan.md');
      expect(health.prdProgress.nextTask).toBe('Real task');
      expect(health.activePlanWarnings).toEqual([]);
      expect(health.structureWarningsCount).toBe(0);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates structural section headings on ready docs', () => {
    expect(validateDocStructure('PRD.md', null)).toEqual([]);
    expect(validateDocStructure('PRD.md', '# Short\nTODO\n')).toEqual([]);
    expect(
      validateDocStructure(
        'PRD.md',
        '# PRD\n\nOnly top-level heading with enough characters to be considered ready in length.\nLine 3 here.\n',
      ),
    ).toEqual(['missing-section-headings']);
    expect(
      validateDocStructure(
        'PRD.md',
        '# PRD\n\n## 1. Problem\nClear problem statement.\n\n## 2. Requirements\n- REQ-01\n',
      ),
    ).toEqual([]);
    expect(
      validateDocStructure(
        'AGENTS.md',
        [
          '# AGENTS.md',
          '',
          '## 1. Mission',
          'Collaborate pragmatically on this project.',
          '<!-- VIBEGUARD:START -->',
          '<!-- VIBEGUARD:END -->',
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it('validates canonical schemas (EN & FR) and flags missing sections or blocks', () => {
    expect(
      validateDocStructure(
        'PRD.md',
        '# PRD\n\n## 1. Problème et vision\nContexte utilisateur.\n\n## 2. Exigences\n- REQ-01\n',
      ),
    ).toEqual([]);
    expect(
      validateDocStructure(
        'PRD.md',
        '# PRD\n\n## 1. Problem\nOnly problem section without requirements or scope.\n',
      ),
    ).toEqual(['missing-section:requirements-or-scope']);

    expect(
      validateDocStructure(
        'plan.md',
        '# Plan\n\n## Goal\nShip auth.\n\n## Changes\n- [ ] Add route\n\n## Verification\n- npm test\n',
      ),
    ).toEqual([]);
    expect(
      validateDocStructure(
        'plan.md',
        '# Plan\n\n## Objectif\nAjouter la route.\n\n## Modifications\nAjouter un fichier sans case.\n',
      ),
    ).toEqual(['missing-section:verification', 'plan-missing-checkboxes']);

    expect(
      validateDocStructure(
        'ARCHITECTURE.md',
        '# ARCH\n\n## 1. Tech Stack\nNode.js\n\n## 2. Module Layout\nsrc/\n\n## 3. Testing Strategy\nVitest\n',
      ),
    ).toEqual([]);
    expect(
      validateDocStructure(
        'ARCHITECTURE.md',
        '# ARCH\n\n## 1. Stack\nNode.js and strict TypeScript.\n\n## 2. Modules\nSource files under src/core/.\n',
      ),
    ).toEqual(['missing-section:flows-or-testing']);

    expect(
      validateDocStructure(
        'README.md',
        '# Demo\n\n## Features\nFast CLI.\n\n## Installation\nRun npm install.\n',
      ),
    ).toEqual([]);
    expect(
      validateDocStructure(
        'README.md',
        '# Demo\n\n## Why\nSimple tool that solves real problems cleanly for developers.\n',
      ),
    ).toEqual(['missing-section:install-or-usage']);

    expect(
      validateDocStructure(
        'AGENTS.md',
        '# AGENTS\n\n## 1. Rules\nAlways run tests before shipping.\n```md\n<!-- VIBEGUARD:START -->\n<!-- VIBEGUARD:END -->\n```\n',
      ),
    ).toEqual(['missing-vibeguard-block']);
    expect(
      validateDocStructure(
        'AGENTS.md',
        '# AGENTS\n\nAlways run tests and strict type checks before shipping code.\nLine three.\n',
      ),
    ).toEqual(['missing-section-headings', 'missing-vibeguard-block']);
  });

  it('detects PRD.md backlog pollution without penalizing legacy MVP PRDs', () => {
    const legacyMvpPrd = [
      '# PRD',
      '',
      '## 1. Problem & Vision',
      'Build a clean CLI.',
      '',
      '## 2. MVP Milestones',
      '- [ ] Implement init command',
    ].join('\n');

    expect(validateDocStructure('PRD.md', legacyMvpPrd, { hasActivePlan: false })).toEqual([]);
    expect(validateDocStructure('PRD.md', legacyMvpPrd, { hasActivePlan: true })).toEqual([
      'prd-backlog-pollution',
    ]);

    const pollutedPrd = [
      '# PRD',
      '',
      '## 1. Problem',
      'Core product framing.',
      '',
      '## 2. Scope',
      '- REQ-01',
      '',
      '## 3. Audit Remediation & Bugfixes',
      '- [x] Fix crash on empty input',
    ].join('\n');

    const saasAuditLogPrd = [
      '# PRD',
      '',
      '## 1. Problem',
      'Enterprise compliance visibility.',
      '',
      '## 2. Audit Log Feature',
      '- [ ] Record admin sign-in events',
    ].join('\n');
    expect(validateDocStructure('PRD.md', saasAuditLogPrd, { hasActivePlan: false })).toEqual([]);

    expect(validateDocStructure('PRD.md', pollutedPrd, { hasActivePlan: false })).toEqual([
      'prd-backlog-pollution',
    ]);
  });

  it('extracts workspace path candidates and detects broken path references safely', async () => {
    const overlongRef = `src/${'a'.repeat(320)}.ts`;
    const sample = [
      '# Architecture',
      '',
      'See [Core Docs](./src/core/docs/docHealth.ts#L10), [Guide](./docs/guide(v2).md),',
      '[Spec](./docs/My%20Spec.md), [Setup](/docs/setup.md), and `src/core/fs/fsHelpers.ts`.',
      `Broken: [Missing](./docs/missing.md), \`src/ide/\`, \`docs/plan/20261206-gone/plan.md\`, \`../../etc/passwd\`, \`${overlongRef}\`.`,
      'Ignored: `https://example.com/a/b`, [Call](tel:+3312345), [Git](ssh://git@example.com/r), [Proto](//cdn.example.com/x.js),',
      '`@modelcontextprotocol/sdk`, `refs/vibeguard/snapshots/*`, `feat/demo`, `docs/plan/<YYYYMMDD>-mvp/plan.md`, `docs/plan/YYYYMMDD-mvp/plan.md`, `dist/hook-runner.cjs`, `text/html`.',
      '',
      '```ts',
      'const insideFence = "src/does/not/exist.ts";',
      '```',
    ].join('\n');

    expect(extractWorkspacePathCandidates(sample)).toEqual([
      './src/core/docs/docHealth.ts',
      './docs/guide(v2).md',
      './docs/My Spec.md',
      '/docs/setup.md',
      'src/core/fs/fsHelpers.ts',
      './docs/missing.md',
      'src/ide/',
      'docs/plan/20261206-gone/plan.md',
      '../../etc/passwd',
      overlongRef,
    ]);

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-docpaths-'));
    try {
      await mkdir(path.join(tmpDir, 'src', 'core', 'docs'), { recursive: true });
      await mkdir(path.join(tmpDir, 'src', 'core', 'fs'), { recursive: true });
      await mkdir(path.join(tmpDir, 'docs'), { recursive: true });
      await writeFile(path.join(tmpDir, 'src', 'core', 'docs', 'docHealth.ts'), '// ok\n', 'utf8');
      await writeFile(path.join(tmpDir, 'src', 'core', 'fs', 'fsHelpers.ts'), '// ok\n', 'utf8');
      await writeFile(path.join(tmpDir, 'docs', 'guide(v2).md'), '# Guide\n', 'utf8');
      await writeFile(path.join(tmpDir, 'docs', 'My Spec.md'), '# Spec\n', 'utf8');
      await writeFile(path.join(tmpDir, 'docs', 'setup.md'), '# Setup\n', 'utf8');

      const broken = await findBrokenDocPathRefs(tmpDir, 'ARCHITECTURE.md', sample);
      expect(broken).toEqual([
        'broken-path-ref:./docs/missing.md',
        'broken-path-ref:src/ide/',
        'broken-path-ref:docs/plan/20261206-gone/plan.md',
        'broken-path-ref:../../etc/passwd',
        `broken-path-ref:${overlongRef}`,
      ]);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('contract: vibeguard-kickoff SKILL.md has balanced fences and 5 valid canonical templates', async () => {
    const skillPath = path.resolve(__dirname, '../../../plugin/skills/vibeguard-kickoff/SKILL.md');
    const skillContent = await readFile(skillPath, 'utf8');
    const lines = skillContent.split(/\r?\n/);

    const templates: string[] = [];
    let activeOuterLength = 0;
    let activeInnerLength = 0;
    let currentTemplateLines: string[] = [];

    for (const line of lines) {
      const fenceMatch = /^(`{3,})(.*)$/.exec(line.trim());
      if (activeOuterLength === 0) {
        if (fenceMatch?.[1]) {
          activeOuterLength = fenceMatch[1].length;
          currentTemplateLines = [];
        }
        continue;
      }

      if (activeInnerLength > 0) {
        if (fenceMatch?.[1] && fenceMatch[1].length >= activeInnerLength && fenceMatch[2] === '') {
          activeInnerLength = 0;
        }
        currentTemplateLines.push(line);
        continue;
      }

      if (fenceMatch?.[1]) {
        if (fenceMatch[1].length >= activeOuterLength && fenceMatch[2] === '') {
          templates.push(currentTemplateLines.join('\n'));
          activeOuterLength = 0;
          currentTemplateLines = [];
        } else {
          activeInnerLength = fenceMatch[1].length;
          currentTemplateLines.push(line);
        }
        continue;
      }

      currentTemplateLines.push(line);
    }

    expect(activeOuterLength).toBe(0);
    expect(activeInnerLength).toBe(0);
    expect(templates).toHaveLength(5);

    const kinds = ['PRD.md', 'plan.md', 'ARCHITECTURE.md', 'README.md', 'AGENTS.md'] as const;
    for (let i = 0; i < kinds.length; i += 1) {
      expect(validateDocStructure(kinds[i]!, templates[i]!)).toEqual([]);
    }
  });

  it('detects Git repository inside monorepo subdirectories', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-dochealth-mono-'));
    try {
      execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir });
      const pkgDir = path.join(tmpDir, 'packages', 'web');
      await mkdir(pkgDir, { recursive: true });

      const health = await inspectWorkspaceDocHealth(pkgDir);
      expect(health.isGitRepo).toBe(true);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('flags plan-missing-cleanup-section only on refactor/removal plans lacking [DELETE] or Cleanup', () => {
    const refactorWithoutCleanup = [
      '# Plan — Refactor Auth Layer',
      '',
      '**Type:** `refactor`',
      '',
      '## Goal Description',
      'Replace legacy session store with stateless JWT.',
      '',
      '## Proposed Changes',
      '- [MODIFY] `src/auth.ts`',
      '- [ ] Migrate session helper',
      '',
      '## Verification Plan',
      '- `npm test`',
    ].join('\n');

    expect(validateDocStructure('plan.md', refactorWithoutCleanup)).toContain(
      'plan-missing-cleanup-section',
    );

    const refactorWithDelete = `${refactorWithoutCleanup}\n- [DELETE] \`src/legacySession.ts\``;
    expect(validateDocStructure('plan.md', refactorWithDelete)).not.toContain(
      'plan-missing-cleanup-section',
    );

    const refactorWithCleanupHeading = `${refactorWithoutCleanup}\n\n## Cleanup\n- Cleanup: None`;
    expect(validateDocStructure('plan.md', refactorWithCleanupHeading)).not.toContain(
      'plan-missing-cleanup-section',
    );

    const additiveFeatPlan = [
      '# Plan — Add Export CSV Button',
      '',
      '**Type:** `feat`',
      '',
      '## Goal Description',
      'Allow users to download filtered analytics as CSV.',
      '',
      '## Proposed Changes',
      '- [NEW] `src/csvExport.ts`',
      '- [ ] Implement CSV serializer',
      '',
      '## Verification Plan',
      '- `npm test`',
    ].join('\n');

    expect(validateDocStructure('plan.md', additiveFeatPlan)).not.toContain(
      'plan-missing-cleanup-section',
    );
  });

  it('populates codeHygiene by default and skips it when checkCodeHygiene is false', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-dochealth-hygiene-'));
    try {
      await mkdir(path.join(tmpDir, 'src'), { recursive: true });
      const bigBody = Array.from({ length: 510 }, (_, i) => `export const v${i} = ${i};`).join(
        '\n',
      );
      await writeFile(path.join(tmpDir, 'src', 'monolith.ts'), `${bigBody}\n`, 'utf8');

      const withHygiene = await inspectWorkspaceDocHealth(tmpDir);
      expect(withHygiene.codeHygiene?.oversizedFiles).toEqual([
        { filePath: 'src/monolith.ts', lineCount: 510 },
      ]);

      const withoutHygiene = await inspectWorkspaceDocHealth(tmpDir, { checkCodeHygiene: false });
      expect(withoutHygiene.codeHygiene).toBeUndefined();
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
