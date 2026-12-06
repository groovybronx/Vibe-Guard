import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  handlePreToolUse,
  handleSessionStart,
  handleStop,
  isDestructiveShellCommand,
  isDocumentationOrConfigPath,
} from './hookHandlers';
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
    writeFileSync(
      path.join(tempDir, 'PRD.md'),
      '# App PRD\n\n## MVP\n- [x] Init\n- [x] Add auth\n\nDetailed scope for the app.\n',
      'utf8',
    );
    const out = await handleSessionStart({ cwd: tempDir });
    const msg = out.injectSteps?.[0]?.systemMessage.systemMessage ?? '';
    expect(msg).toContain('2/2 (100%)');
    expect(msg).toContain('100% complete');
    expect(msg).toContain('maintenance mode');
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
    expect(isDestructiveShellCommand('git push --force origin main')).not.toBeNull();
    expect(isDestructiveShellCommand('git -C /repo push --force origin main')).not.toBeNull();
    expect(isDestructiveShellCommand('git -c user.name=bot push -f origin main')).not.toBeNull();
    expect(isDestructiveShellCommand('git push --force=true origin main')).not.toBeNull();
    expect(isDestructiveShellCommand('git push origin +main')).not.toBeNull();
    expect(isDestructiveShellCommand('git push origin +HEAD:main')).not.toBeNull();
    expect(isDestructiveShellCommand('git push +main')).not.toBeNull();
    expect(isDestructiveShellCommand('git push -f')).not.toBeNull();
    expect(isDestructiveShellCommand('git reset --hard')).not.toBeNull();
    expect(isDestructiveShellCommand('git reset --hard HEAD~1')).not.toBeNull();
    expect(isDestructiveShellCommand('git reset --hard origin/main')).not.toBeNull();
    expect(isDestructiveShellCommand('git -C /repo reset --hard')).not.toBeNull();
    expect(isDestructiveShellCommand("sh -c 'git push --force origin main'")).not.toBeNull();
    expect(isDestructiveShellCommand('bash -lc "git reset --hard"')).not.toBeNull();
    expect(isDestructiveShellCommand('env FOO=1 git reset --hard origin/main')).not.toBeNull();
    expect(isDestructiveShellCommand('sudo -u deploy git push -f origin main')).not.toBeNull();
    expect(isDestructiveShellCommand('doas -u root git reset --hard')).not.toBeNull();
    expect(isDestructiveShellCommand('time git push --force origin main')).not.toBeNull();
    expect(isDestructiveShellCommand('nohup git reset --hard')).not.toBeNull();
    expect(isDestructiveShellCommand('nice -n 5 git reset --hard')).not.toBeNull();
    expect(isDestructiveShellCommand('timeout 10 git reset --hard')).not.toBeNull();
    expect(isDestructiveShellCommand('if true; then git push -f origin main; fi')).not.toBeNull();
    expect(isDestructiveShellCommand('(git reset --hard)')).not.toBeNull();
    expect(isDestructiveShellCommand('echo $(git reset --hard)')).not.toBeNull();
    expect(isDestructiveShellCommand('rm -r -f .git')).not.toBeNull();
    expect(isDestructiveShellCommand('rm -fr .git')).not.toBeNull();
    expect(isDestructiveShellCommand('rm --recursive --force ./repo/.git')).not.toBeNull();
    expect(isDestructiveShellCommand("sh -c 'git push --force-with-lease origin main'")).toBeNull();
    expect(isDestructiveShellCommand('env FOO=1 git status')).toBeNull();
    expect(isDestructiveShellCommand('git push --force-with-lease origin main')).toBeNull();
    expect(isDestructiveShellCommand('git push --force-with-lease origin feat/x')).toBeNull();
    expect(isDestructiveShellCommand('git push origin main')).toBeNull();
    expect(isDestructiveShellCommand('git push --force origin feat/x')).toBeNull();
    expect(isDestructiveShellCommand('git reset --soft HEAD~1')).toBeNull();
    expect(isDestructiveShellCommand('git reset HEAD file.ts')).toBeNull();
    expect(isDestructiveShellCommand('rm -rf node_modules')).toBeNull();
    expect(isDestructiveShellCommand('rm -f .gitignore')).toBeNull();

    const forceRes = await handlePreToolUse({
      cwd: tempDir,
      toolCall: { name: 'run_command', args: { CommandLine: 'git push --force origin main' } },
    });
    expect(forceRes.decision).toBe('force_ask');

    const safeRes = await handlePreToolUse({
      cwd: tempDir,
      toolCall: { name: 'run_command', args: { CommandLine: 'npm test' } },
    });
    expect(safeRes.decision).toBe('allow');
  });

  it('asks non-blockingly when writing app code without PRD.md, but allows docs/configs', async () => {
    expect(isDocumentationOrConfigPath('PRD.md')).toBe(true);
    expect(isDocumentationOrConfigPath('src/index.ts')).toBe(false);
    expect(isDocumentationOrConfigPath('')).toBe(false);

    const docWrite = await handlePreToolUse({
      cwd: tempDir,
      toolCall: { name: 'write_file', args: { Path: path.join(tempDir, 'PRD.md') } },
    });
    expect(docWrite.decision).toBe('allow');

    const codeWrite = await handlePreToolUse({
      cwd: tempDir,
      toolCall: { name: 'write_file', args: { Path: path.join(tempDir, 'src/index.ts') } },
    });
    expect(codeWrite.decision).toBe('ask');
    expect(codeWrite.reason).toContain('PRD.md');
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
});
