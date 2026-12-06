import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  handlePreToolUse,
  handleSessionStart,
  handleStop,
  isDocumentationOrConfigPath,
} from './hookHandlers';
import { inspectWorkspaceDocHealth } from '../docs/docHealth';
import { loadWorkspaceRegistry } from './workspaceStore';

describe('hookHandlers', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'vg-hooks-handler-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('injects kickoff guidance on SessionStart for empty folders', async () => {
    const out = await handleSessionStart({ cwd: tempDir });
    const msg = out.injectSteps?.[0]?.systemMessage.systemMessage ?? '';
    expect(msg).toContain('empty-folder');
    expect(msg).toContain('vibeguard-kickoff');
  });

  it('injects PRD progress and next task on SessionStart when PRD.md is ready', async () => {
    writeFileSync(
      path.join(tempDir, 'PRD.md'),
      '# App PRD\n\n## MVP\n- [x] Init\n- [ ] Add auth\n\nDetailed scope for the app.\n',
      'utf8',
    );
    const out = await handleSessionStart({ cwd: tempDir });
    const msg = out.injectSteps?.[0]?.systemMessage.systemMessage ?? '';
    expect(msg).toContain('1/2 (50%)');
    expect(msg).toContain('Add auth');
    expect(msg).toContain('vibeguard-milestone');
  });

  it('injects maintenance guidance on SessionStart when PRD.md is 100% complete', async () => {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir });
    writeFileSync(path.join(tempDir, '.editorconfig'), 'root = true\n', 'utf8');
    writeFileSync(path.join(tempDir, 'lefthook.yml'), 'pre-commit:\n', 'utf8');
    writeFileSync(
      path.join(tempDir, 'PRD.md'),
      '# App PRD\n\n## MVP\n- [x] Init\n- [x] Add auth\n\nDetailed scope for the app.\n',
      'utf8',
    );
    const out = await handleSessionStart({ cwd: tempDir });
    const msg = out.injectSteps?.[0]?.systemMessage.systemMessage ?? '';
    expect(msg).toContain('Workspace phase: ready-for-release');
    expect(msg).toContain('2/2 (100%)');
    expect(msg).toContain('100% complete');
    expect(msg).toContain('maintenance mode');
  });

  it('prioritizes setup guidance on SessionStart when phase is needs-setup even if PRD.md is 100% complete', async () => {
    writeFileSync(
      path.join(tempDir, 'PRD.md'),
      '# App PRD\n\n## MVP\n- [x] Init\n- [x] Add auth\n\nDetailed scope for the app.\n',
      'utf8',
    );
    const out = await handleSessionStart({ cwd: tempDir });
    const msg = out.injectSteps?.[0]?.systemMessage.systemMessage ?? '';
    expect(msg).toContain('Workspace phase: needs-setup');
    expect(msg).toContain('2/2 (100%)');
    expect(msg).toContain('Missing setup baseline: Git, .editorconfig, lefthook.yml');
    expect(msg).toContain('VibeGuard Setup Guard');
    expect(msg).not.toContain('maintenance mode');
  });

  it('surfaces Doc structure warnings on SessionStart only when structural issues exist', async () => {
    writeFileSync(
      path.join(tempDir, 'PRD.md'),
      '# App PRD\n\n## 1. Problem\nCore problem.\n\n## 2. Scope\n- REQ-01\n',
      'utf8',
    );
    const cleanOut = await handleSessionStart({ cwd: tempDir });
    const cleanMsg = cleanOut.injectSteps?.[0]?.systemMessage.systemMessage ?? '';
    expect(cleanMsg).not.toContain('Doc structure warnings');

    writeFileSync(
      path.join(tempDir, 'PRD.md'),
      '# App PRD\n\n## 1. Problem\nCore problem.\n\n## 2. Scope\n- REQ-01\n\n## 3. Bugfixes\n- [ ] Fix crash\n',
      'utf8',
    );
    writeFileSync(
      path.join(tempDir, 'ARCHITECTURE.md'),
      '# Architecture\n\n## 1. Stack\nTS\n\n## 2. Modules\nSee `src/legacy/removed.ts`.\n\n## 3. Testing\nVitest\n',
      'utf8',
    );
    const driftOut = await handleSessionStart({ cwd: tempDir });
    const driftMsg = driftOut.injectSteps?.[0]?.systemMessage.systemMessage ?? '';
    expect(driftMsg).toContain('Doc structure warnings (2):');
    expect(driftMsg).toContain('prd-backlog-pollution');
    expect(driftMsg).toContain('broken-path-ref:src/legacy/removed.ts');
  });

  it('flags destructive shell commands with force_ask and allows safe commands', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'vg-hooks-data-'));
    try {
      const forceRes = await handlePreToolUse(
        {
          cwd: tempDir,
          toolCall: { name: 'run_command', args: { CommandLine: 'git push --force origin main' } },
        },
        { dataDir },
      );
      expect(forceRes.decision).toBe('force_ask');

      const safeRes = await handlePreToolUse(
        {
          cwd: tempDir,
          toolCall: { name: 'run_command', args: { CommandLine: 'npm test' } },
        },
        { dataDir },
      );
      expect(safeRes.decision).toBe('allow');
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('asks non-blockingly with 1h cooldown when writing app code without PRD.md, but allows docs/configs', async () => {
    expect(isDocumentationOrConfigPath('PRD.md')).toBe(true);
    expect(isDocumentationOrConfigPath('.env.example')).toBe(true);
    expect(isDocumentationOrConfigPath('.antigravity/rules.md')).toBe(true);
    expect(isDocumentationOrConfigPath('src/index.ts')).toBe(false);
    expect(isDocumentationOrConfigPath('')).toBe(false);

    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'vg-hooks-prd-data-'));
    try {
      const docWrite = await handlePreToolUse(
        {
          cwd: tempDir,
          toolCall: { name: 'write_file', args: { Path: path.join(tempDir, 'PRD.md') } },
        },
        { dataDir },
      );
      expect(docWrite.decision).toBe('allow');

      const firstCodeWrite = await handlePreToolUse(
        {
          cwd: tempDir,
          toolCall: { name: 'write_file', args: { Path: path.join(tempDir, 'src/index.ts') } },
        },
        { dataDir, prdReminderCooldownMs: 3_600_000, now: 1_000_000 },
      );
      expect(firstCodeWrite.decision).toBe('ask');
      expect(firstCodeWrite.reason).toContain('PRD.md');

      const secondCodeWrite = await handlePreToolUse(
        {
          cwd: tempDir,
          toolCall: { name: 'write_file', args: { filePath: path.join(tempDir, 'src/other.ts') } },
        },
        { dataDir, prdReminderCooldownMs: 3_600_000, now: 1_000_500 },
      );
      expect(secondCodeWrite.decision).toBe('allow');

      const afterCooldown = await handlePreToolUse(
        {
          cwd: tempDir,
          toolCall: { name: 'write_file', args: { file_path: path.join(tempDir, 'src/third.ts') } },
        },
        { dataDir, prdReminderCooldownMs: 3_600_000, now: 1_000_000 + 3_600_001 },
      );
      expect(afterCooldown.decision).toBe('ask');
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('prompts only once for concurrent missing-PRD.md edits under cooldown lock', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'vg-hooks-prd-conc-'));
    try {
      const results = await Promise.all([
        handlePreToolUse(
          {
            cwd: tempDir,
            toolCall: { name: 'write_file', args: { Path: path.join(tempDir, 'src/a.ts') } },
          },
          { dataDir, prdReminderCooldownMs: 3_600_000, now: 5_000_000 },
        ),
        handlePreToolUse(
          {
            cwd: tempDir,
            toolCall: { name: 'write_file', args: { Path: path.join(tempDir, 'src/b.ts') } },
          },
          { dataDir, prdReminderCooldownMs: 3_600_000, now: 5_000_000 },
        ),
      ]);
      expect(results.filter((r) => r.decision === 'ask')).toHaveLength(1);
      expect(results.filter((r) => r.decision === 'allow')).toHaveLength(1);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it('triggers at most one Stop continuation when code changed without updating PRD.md', async () => {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.email', 'test@vibeguard.dev'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.name', 'VibeGuard Test'], { cwd: tempDir });
    execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: tempDir });
    writeFileSync(
      path.join(tempDir, 'PRD.md'),
      '# App PRD\n\n## MVP\n- [ ] Build core\n\nDetailed scope for the app.\n',
      'utf8',
    );
    writeFileSync(path.join(tempDir, 'app.ts'), 'export const x = 1;\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: tempDir });
    execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'chore: init'], { cwd: tempDir });

    // Modify source file without touching PRD.md
    writeFileSync(path.join(tempDir, 'app.ts'), 'export const x = 2;\n', 'utf8');

    const firstStop = await handleStop({
      cwd: tempDir,
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: false,
      fullyIdle: true,
    });
    expect(firstStop.decision).toBe('continue');

    // Second stop with continuationActive: true must always allow (anti-loop)
    const secondStop = await handleStop({
      cwd: tempDir,
      terminationReason: 'NO_TOOL_CALL',
      continuationActive: true,
      fullyIdle: true,
    });
    expect(secondStop.decision).toBe('allow');
  });

  it('persists active workspace into plugin dataDir on SessionStart', async () => {
    const dataDir = path.join(tempDir, '.vg-data');
    await handleSessionStart({ workspacePaths: [tempDir] }, { dataDir });

    const registry = await loadWorkspaceRegistry(dataDir);
    expect(registry.activeWorkspace).toBe(path.resolve(tempDir));
    expect(registry.recentWorkspaces).toContain(path.resolve(tempDir));
  });

  it('reminds gently with cooldown when editing code on main with remote origin', async () => {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.email', 'test@vibeguard.dev'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.name', 'VibeGuard Test'], { cwd: tempDir });
    execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: tempDir });
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/example/demo.git'], {
      cwd: tempDir,
    });
    writeFileSync(
      path.join(tempDir, 'PRD.md'),
      '# App PRD\n\n## MVP\n- [ ] Build core\n\nDetailed scope for the app.\n',
      'utf8',
    );
    execFileSync('git', ['add', '-A'], { cwd: tempDir });
    execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'chore: init'], { cwd: tempDir });

    const stateDir = mkdtempSync(path.join(os.tmpdir(), 'vg-hooks-branch-state-'));
    try {
      const branchStateFilePath = path.join(stateDir, 'branch-state.json');
      const snapStateFilePath = path.join(stateDir, 'snap-state.json');

      const firstEdit = await handlePreToolUse(
        {
          cwd: tempDir,
          toolCall: { name: 'write_file', args: { Path: path.join(tempDir, 'src/app.ts') } },
        },
        {
          dataDir: stateDir,
          branchStateFilePath,
          stateFilePath: snapStateFilePath,
          branchReminderCooldownMs: 3_600_000,
          now: 1_000_000,
        },
      );
      expect(firstEdit.decision).toBe('ask');
      expect(firstEdit.reason).toContain('vibeguard-git-flow');

      // Within cooldown: should allow without nagging
      const secondEdit = await handlePreToolUse(
        {
          cwd: tempDir,
          toolCall: { name: 'write_file', args: { Path: path.join(tempDir, 'src/app.ts') } },
        },
        {
          dataDir: stateDir,
          branchStateFilePath,
          stateFilePath: snapStateFilePath,
          branchReminderCooldownMs: 3_600_000,
          now: 1_100_000,
        },
      );
      expect(secondEdit.decision).toBe('allow');

      // On a feature branch: should allow even after cooldown
      execFileSync('git', ['checkout', '-b', 'feat/auth'], { cwd: tempDir });
      const featureBranchEdit = await handlePreToolUse(
        {
          cwd: tempDir,
          toolCall: { name: 'write_file', args: { Path: path.join(tempDir, 'src/app.ts') } },
        },
        {
          dataDir: stateDir,
          branchStateFilePath,
          stateFilePath: snapStateFilePath,
          branchReminderCooldownMs: 3_600_000,
          now: 10_000_000,
        },
      );
      expect(featureBranchEdit.decision).toBe('allow');
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it('surfaces Radar findings on dirty files once in handleStop and respects continuationActive', async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), 'vg-stop-radar-'));
    try {
      execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tempDir });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tempDir });
      writeFileSync(path.join(tempDir, 'README.md'), '# Test\n', 'utf8');
      execFileSync('git', ['add', '-A'], { cwd: tempDir });
      execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'chore: init'], { cwd: tempDir });

      writeFileSync(
        path.join(tempDir, 'leak.ts'),
        'export const key = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;\n',
        'utf8',
      );

      const { handleStop } = await import('./hookHandlers');
      const firstStop = await handleStop(
        { cwd: tempDir, continuationActive: false },
        { dataDir: path.join(tempDir, '.vg-data') },
      );
      expect(firstStop.decision).toBe('continue');
      expect(firstStop.reason).toContain('VibeGuard Radar Stop Check');

      const secondStop = await handleStop(
        { cwd: tempDir, continuationActive: true },
        { dataDir: path.join(tempDir, '.vg-data') },
      );
      expect(secondStop.decision).toBe('allow');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('combines Radar findings and unfinished PRD reminder in a single handleStop continuation', async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), 'vg-stop-combined-'));
    try {
      execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tempDir });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tempDir });
      writeFileSync(
        path.join(tempDir, 'PRD.md'),
        '# Demo PRD\n\n## MVP\n- [x] Init\n- [ ] Pending item\n\nLong enough description for ready status.\n',
        'utf8',
      );
      execFileSync('git', ['add', '-A'], { cwd: tempDir });
      execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'chore: init'], { cwd: tempDir });

      writeFileSync(
        path.join(tempDir, 'leak.ts'),
        'export const key = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;\n',
        'utf8',
      );

      const res = await handleStop(
        { cwd: tempDir, continuationActive: false },
        { dataDir: path.join(tempDir, '.vg-data') },
      );
      expect(res.decision).toBe('continue');
      expect(res.reason).toContain('leak.ts');
      expect(res.reason).toContain('PRD.md');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('rejects dirty symlinks targeting files outside the workspace and skips files > 512 KiB in handleStop', async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), 'vg-stop-symlink-'));
    const externalDir = mkdtempSync(path.join(os.tmpdir(), 'vg-stop-ext-'));
    try {
      execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tempDir });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tempDir });
      writeFileSync(path.join(tempDir, 'README.md'), '# Test\n', 'utf8');
      execFileSync('git', ['add', '-A'], { cwd: tempDir });
      execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'chore: init'], { cwd: tempDir });

      const externalSecret = path.join(externalDir, 'secret.ts');
      writeFileSync(
        externalSecret,
        'export const key = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;\n',
        'utf8',
      );
      symlinkSync(externalSecret, path.join(tempDir, 'leaked.ts'));

      const hugeContent =
        '// '.padEnd(520 * 1024, 'a') +
        '\nexport const key = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;\n';
      writeFileSync(path.join(tempDir, 'huge.ts'), hugeContent, 'utf8');

      const res = await handleStop(
        { cwd: tempDir, continuationActive: false },
        { dataDir: path.join(tempDir, '.vg-data') },
      );
      expect(res.decision).toBe('allow');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
      rmSync(externalDir, { recursive: true, force: true });
    }
  });

  it('serializes concurrent handlePreToolUse auto-snapshots under cooldown lock', async () => {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.email', 'test@vibeguard.dev'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.name', 'VibeGuard Test'], { cwd: tempDir });
    execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: tempDir });
    writeFileSync(
      path.join(tempDir, 'PRD.md'),
      '# App PRD\n\n## MVP\n- [ ] Build core\n\nDetailed scope for the app.\n',
      'utf8',
    );
    writeFileSync(path.join(tempDir, 'app.ts'), 'export const v = 1;\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: tempDir });
    execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'chore: init'], { cwd: tempDir });

    writeFileSync(path.join(tempDir, 'app.ts'), 'export const v = 2;\n', 'utf8');

    const stateDir = mkdtempSync(path.join(os.tmpdir(), 'vg-hooks-state-'));
    try {
      const stateFilePath = path.join(stateDir, 'autosnap-state.json');
      const branchStateFilePath = path.join(stateDir, 'branch-state.json');

      await Promise.all([
        handlePreToolUse(
          { cwd: tempDir, toolCall: { name: 'write_file', args: { Path: 'src/a.ts' } } },
          {
            dataDir: stateDir,
            stateFilePath,
            branchStateFilePath,
            autoSnapshotCooldownMs: 120_000,
            now: 5_000_000,
          },
        ),
        handlePreToolUse(
          { cwd: tempDir, toolCall: { name: 'write_file', args: { Path: 'src/b.ts' } } },
          {
            dataDir: stateDir,
            stateFilePath,
            branchStateFilePath,
            autoSnapshotCooldownMs: 120_000,
            now: 5_000_000,
          },
        ),
      ]);

      const refsOut = execFileSync(
        'git',
        ['for-each-ref', '--format=%(refname)', 'refs/vibeguard/snapshots'],
        { cwd: tempDir, encoding: 'utf8' },
      ).trim();
      const refs = refsOut.length > 0 ? refsOut.split(/\r?\n/) : [];
      expect(refs).toHaveLength(1);
    } finally {
      rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it('allows concurrent auto-snapshots across distinct workspaces sharing a cooldown state file', async () => {
    const wsA = mkdtempSync(path.join(os.tmpdir(), 'vg-ws-a-'));
    const wsB = mkdtempSync(path.join(os.tmpdir(), 'vg-ws-b-'));
    try {
      for (const ws of [wsA, wsB]) {
        execFileSync('git', ['init', '-b', 'main'], { cwd: ws });
        execFileSync('git', ['config', 'user.email', 'test@vibeguard.dev'], { cwd: ws });
        execFileSync('git', ['config', 'user.name', 'VibeGuard Test'], { cwd: ws });
        execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: ws });
        writeFileSync(
          path.join(ws, 'PRD.md'),
          '# App PRD\n\n## MVP\n- [ ] Build core\n\nDetailed scope for the app.\n',
          'utf8',
        );
        writeFileSync(path.join(ws, 'app.ts'), 'export const v = 1;\n', 'utf8');
        execFileSync('git', ['add', '-A'], { cwd: ws });
        execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'chore: init'], { cwd: ws });
        writeFileSync(path.join(ws, 'app.ts'), 'export const v = 2;\n', 'utf8');
      }

      const sharedState = path.join(tempDir, 'shared-autosnap.json');
      const sharedBranchState = path.join(tempDir, 'shared-branch.json');

      await Promise.all([
        handlePreToolUse(
          { cwd: wsA, toolCall: { name: 'write_file', args: { Path: 'src/a.ts' } } },
          {
            dataDir: tempDir,
            stateFilePath: sharedState,
            branchStateFilePath: sharedBranchState,
            autoSnapshotCooldownMs: 120_000,
            now: 7_000_000,
          },
        ),
        handlePreToolUse(
          { cwd: wsB, toolCall: { name: 'write_file', args: { Path: 'src/b.ts' } } },
          {
            dataDir: tempDir,
            stateFilePath: sharedState,
            branchStateFilePath: sharedBranchState,
            autoSnapshotCooldownMs: 120_000,
            now: 7_000_000,
          },
        ),
      ]);

      for (const ws of [wsA, wsB]) {
        const refsOut = execFileSync(
          'git',
          ['for-each-ref', '--format=%(refname)', 'refs/vibeguard/snapshots'],
          { cwd: ws, encoding: 'utf8' },
        ).trim();
        expect(refsOut.length > 0 ? refsOut.split(/\r?\n/) : []).toHaveLength(1);
      }
    } finally {
      rmSync(wsA, { recursive: true, force: true });
      rmSync(wsB, { recursive: true, force: true });
    }
  });

  it('surfaces Code hygiene warning on SessionStart and Hygiene Stop Check on oversized dirty source files', async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), 'vg-hygiene-hooks-'));
    try {
      execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tempDir });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tempDir });
      writeFileSync(path.join(tempDir, 'README.md'), '# Hygiene Test\n', 'utf8');
      execFileSync('git', ['add', '-A'], { cwd: tempDir });
      execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'chore: init'], { cwd: tempDir });

      mkdirSync(path.join(tempDir, 'src'), { recursive: true });
      const bigBody = Array.from({ length: 520 }, (_, i) => `export const x${i} = ${i};`).join(
        '\n',
      );
      writeFileSync(path.join(tempDir, 'src', 'big.ts'), `${bigBody}\n`, 'utf8');

      const sessionOut = await handleSessionStart(
        { cwd: tempDir },
        { dataDir: path.join(tempDir, '.vg-data') },
      );
      const sessionMsg = sessionOut.injectSteps?.[0]?.systemMessage?.systemMessage ?? '';
      expect(sessionMsg).toContain(
        'Code hygiene: 1 oversized source file(s) (>500 LOC): src/big.ts (520 LOC)',
      );

      const { handleStop } = await import('./hookHandlers');
      const stopOut = await handleStop(
        { cwd: tempDir, continuationActive: false },
        { dataDir: path.join(tempDir, '.vg-data') },
      );
      expect(stopOut.decision).toBe('continue');
      expect(stopOut.reason).toContain('VibeGuard Hygiene Stop Check');
      expect(stopOut.reason).toContain('src/big.ts (520 LOC)');

      const stopRepeat = await handleStop(
        { cwd: tempDir, continuationActive: true },
        { dataDir: path.join(tempDir, '.vg-data') },
      );
      expect(stopRepeat.decision).toBe('allow');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('injects needs-setup baseline and skeleton docs warnings on SessionStart', async () => {
    writeFileSync(
      path.join(tempDir, 'PRD.md'),
      '# App PRD\n\n## 1. Problem\nCore problem.\n\n## 2. Scope\n- REQ-01\n',
      'utf8',
    );
    writeFileSync(
      path.join(tempDir, 'README.md'),
      '# App\n\nTODO: fill project overview.\n',
      'utf8',
    );
    const out = await handleSessionStart({ cwd: tempDir });
    const msg = out.injectSteps?.[0]?.systemMessage.systemMessage ?? '';
    expect(msg).toContain('Workspace phase: needs-setup');
    expect(msg).toContain('Skeleton docs (unfilled): README.md');
    expect(msg).toContain('Missing setup baseline: Git, .editorconfig, lefthook.yml');
    expect(msg).toContain('VibeGuard Setup Guard');
  });

  it('enforces executionNum, error, and sub-plan guards in handleStop', async () => {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.email', 'test@vibeguard.dev'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.name', 'VibeGuard Test'], { cwd: tempDir });
    execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: tempDir });
    mkdirSync(path.join(tempDir, 'docs', 'plan', '20261206-demo'), { recursive: true });
    writeFileSync(
      path.join(tempDir, 'PRD.md'),
      '# App PRD\n\n## 1. Problem\nCore problem.\n\n## 2. Scope\n- REQ-01\n',
      'utf8',
    );
    writeFileSync(
      path.join(tempDir, 'docs', 'plan', '20261206-demo', 'plan.md'),
      '# Plan\n\n- [ ] Task 1\n',
      'utf8',
    );
    writeFileSync(path.join(tempDir, 'app.ts'), 'export const a = 1;\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: tempDir });
    execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'chore: init'], { cwd: tempDir });

    writeFileSync(path.join(tempDir, 'app.ts'), 'export const a = 2;\n', 'utf8');

    const byExecNum = await handleStop({ cwd: tempDir, executionNum: 1 });
    expect(byExecNum.decision).toBe('allow');

    const byError = await handleStop({ cwd: tempDir, error: 'tool failed' });
    expect(byError.decision).toBe('allow');

    writeFileSync(
      path.join(tempDir, 'docs', 'plan', '20261206-demo', 'f03-subplan.md'),
      '# Subplan\n\nUpdated.\n',
      'utf8',
    );
    const withSubplanTouched = await handleStop({ cwd: tempDir });
    expect(withSubplanTouched.decision).toBe('allow');
  });

  it('supports end-to-end F04 flow from empty-folder kickoff to milestone completion', async () => {
    const dataDir = path.join(tempDir, '.vg-data');

    // 1. Empty folder: SessionStart recommends vibeguard-kickoff; app writes prompt non-blockingly
    const emptySession = await handleSessionStart({ cwd: tempDir }, { dataDir });
    const emptyMsg = emptySession.injectSteps?.[0]?.systemMessage.systemMessage ?? '';
    expect(emptyMsg).toContain('Workspace phase: empty-folder');
    expect(emptyMsg).toContain('vibeguard-kickoff');

    const docWrite = await handlePreToolUse(
      {
        cwd: tempDir,
        toolCall: { name: 'write_file', args: { Path: path.join(tempDir, 'PRD.md') } },
      },
      { dataDir },
    );
    expect(docWrite.decision).toBe('allow');

    const appWriteBeforeKickoff = await handlePreToolUse(
      {
        cwd: tempDir,
        toolCall: { name: 'write_file', args: { Path: path.join(tempDir, 'src/app.ts') } },
      },
      { dataDir },
    );
    expect(appWriteBeforeKickoff.decision).toBe('ask');
    expect(appWriteBeforeKickoff.reason).toContain('vibeguard-kickoff');

    // 2. Kickoff: create the 5 canonical docs
    mkdirSync(path.join(tempDir, 'docs', 'plan', '20261207-mvp'), { recursive: true });
    mkdirSync(path.join(tempDir, 'src'), { recursive: true });
    writeFileSync(path.join(tempDir, 'src', 'app.ts'), 'export const app = "init";\n', 'utf8');
    writeFileSync(
      path.join(tempDir, 'PRD.md'),
      [
        '# PRD — Demo App',
        '',
        '## 1. Problem & Value Proposition',
        'Teams need fast local checks.',
        '',
        '## 2. Guiding Principles',
        '1. **Keep it simple:** Zero hidden state.',
        '',
        '## 3. User Journey & Scope',
        '- **In Scope:** CLI health check.',
        '',
        '## 4. Requirements & Acceptance Criteria',
        '- **`REQ-01` (Health):** Report workspace status cleanly.',
        '  _Acceptance Criteria:_ Exit 0 on healthy workspace.',
        '',
        '## 5. High-Level Architecture',
        '```text',
        'src/',
        '└── app.ts',
        '```',
      ].join('\n'),
      'utf8',
    );
    const planPath = path.join(tempDir, 'docs', 'plan', '20261207-mvp', 'plan.md');
    writeFileSync(
      planPath,
      [
        '# Plan — MVP (`2026-12-07`)',
        '',
        '**Type:** `feat`',
        '**References:** `REQ-01`',
        '',
        '## Goal Description',
        'Implement the initial MVP entrypoint.',
        '',
        '## Proposed Changes',
        '- **[NEW]** `src/app.ts` — Application entrypoint',
        '',
        '#### Execution Checklist',
        '- [ ] Implement API entrypoint',
        '- [ ] Add unit tests',
        '',
        '## Verification Plan',
        '- `npm test`',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      path.join(tempDir, 'ARCHITECTURE.md'),
      [
        '# ARCHITECTURE — Demo App',
        '',
        '## 1. Guiding Principles',
        '- **Separation of Concerns:** Keep domain pure.',
        '',
        '## 2. Tech Stack',
        '- **Language:** TypeScript',
        '',
        '## 3. Module Layout',
        '```text',
        'src/',
        '└── app.ts',
        '```',
        '',
        '## 4. Key Data Flows',
        '1. Read input and return status.',
        '',
        '## 5. Testing Strategy',
        '- **Unit Tests:** Vitest',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      path.join(tempDir, 'README.md'),
      [
        '# Demo App',
        '',
        '## Why Demo App',
        'Fast local checks.',
        '',
        '## Installation',
        '```bash',
        'npm install',
        '```',
        '',
        '## Verification',
        '```bash',
        'npm test',
        '```',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      path.join(tempDir, 'AGENTS.md'),
      [
        '# AGENTS.md — Demo App',
        '',
        '## 1. Mission & Posture',
        'Pragmatic engineering.',
        '',
        '## 2. Architecture & Boundaries',
        '- Keep core pure.',
        '',
        '## 3. Technical Constraints & Quality',
        '- Strict typing, zero any.',
        '',
        '<!-- VIBEGUARD:START -->',
        '<!-- VIBEGUARD:END -->',
      ].join('\n'),
      'utf8',
    );

    const afterKickoff = await inspectWorkspaceDocHealth(tempDir);
    expect(afterKickoff.phase).toBe('needs-setup');
    expect(afterKickoff.structureWarningsCount).toBe(0);
    expect(afterKickoff.activePlanPath).toBe('docs/plan/20261207-mvp/plan.md');
    expect(afterKickoff.prdProgress).toMatchObject({
      done: 0,
      total: 2,
      percent: 0,
      nextTask: 'Implement API entrypoint',
    });

    // 3. Setup baseline (Git + .editorconfig + lefthook.yml) -> transitions to in-progress
    execFileSync('git', ['init', '-b', 'main'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.email', 'test@vibeguard.dev'], { cwd: tempDir });
    execFileSync('git', ['config', 'user.name', 'VibeGuard Test'], { cwd: tempDir });
    execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: tempDir });
    writeFileSync(path.join(tempDir, '.editorconfig'), 'root = true\n', 'utf8');
    writeFileSync(path.join(tempDir, 'lefthook.yml'), 'pre-commit:\n  commands: {}\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: tempDir });
    execFileSync('git', ['commit', '--no-gpg-sign', '-m', 'chore: kickoff and setup'], {
      cwd: tempDir,
    });

    const inProgressSession = await handleSessionStart({ cwd: tempDir }, { dataDir });
    const inProgressMsg = inProgressSession.injectSteps?.[0]?.systemMessage.systemMessage ?? '';
    expect(inProgressMsg).toContain('Workspace phase: in-progress');
    expect(inProgressMsg).toContain(
      'Plan (docs/plan/20261207-mvp/plan.md) progress: 0/2 (0%) — Next task: "Implement API entrypoint"',
    );
    expect(inProgressMsg).toContain('vibeguard-milestone');

    // 4. Modify app code without updating plan -> Stop reminds to update active plan
    writeFileSync(path.join(tempDir, 'src', 'app.ts'), 'export const app = "v1";\n', 'utf8');
    const stopCheck = await handleStop({ cwd: tempDir }, { dataDir });
    expect(stopCheck.decision).toBe('continue');
    expect(stopCheck.reason).toContain('docs/plan/20261207-mvp/plan.md');

    // 5. Complete checklist -> transitions to ready-for-release
    writeFileSync(
      planPath,
      [
        '# Plan — MVP (`2026-12-07`)',
        '',
        '**Type:** `feat`',
        '**References:** `REQ-01`',
        '',
        '## Goal Description',
        'Implement the initial MVP entrypoint.',
        '',
        '## Proposed Changes',
        '- **[NEW]** `src/app.ts` — Application entrypoint',
        '',
        '#### Execution Checklist',
        '- [x] Implement API entrypoint',
        '- [x] Add unit tests',
        '',
        '## Verification Plan',
        '- `npm test`',
      ].join('\n'),
      'utf8',
    );
    const readySession = await handleSessionStart({ cwd: tempDir }, { dataDir });
    const readyMsg = readySession.injectSteps?.[0]?.systemMessage.systemMessage ?? '';
    expect(readyMsg).toContain('Workspace phase: ready-for-release');
    expect(readyMsg).toContain('100%');
  });
});
