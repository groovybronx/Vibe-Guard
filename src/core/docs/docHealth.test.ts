import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  evaluateDocContentStatus,
  inspectWorkspaceDocHealth,
  parsePrdProgress,
  validateDocStructure,
} from './docHealth';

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
        '# Demo PRD\n\n## Vision\nDetailed product framing text here.\n',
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
        '# Real Plan\n\n## Lot 1\n- [ ] Real task\n',
        'utf8',
      );

      const health = await inspectWorkspaceDocHealth(tmpDir);
      expect(health.activePlanPath).toBe('docs/plan/20261204-real-plan/plan.md');
      expect(health.prdProgress.nextTask).toBe('Real task');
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
        '# AGENTS.md\n\n## 1. Mission\nCollaborate pragmatically on this project.\n',
      ),
    ).toEqual([]);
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
});
