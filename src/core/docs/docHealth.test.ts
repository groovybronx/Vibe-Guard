import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateDocContentStatus, inspectWorkspaceDocHealth, parsePrdProgress } from './docHealth';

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

      await mkdir(path.join(tmpDir, '.git'), { recursive: true });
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
});
