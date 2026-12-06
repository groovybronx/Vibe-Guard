import { mkdtemp, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as hookHandlers from '../core/plugin/hookHandlers';
import { normalizeHookEventName, runHookFromRawInput } from './hookRunner';

describe('hookRunner', () => {
  const tempDirs: string[] = [];

  async function createTempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'vg-runner-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('normalizes kebab-case and PascalCase hook event names case-insensitively', () => {
    expect(normalizeHookEventName('session-start')).toBe('session-start');
    expect(normalizeHookEventName('SessionStart')).toBe('session-start');
    expect(normalizeHookEventName('  PRE-TOOL-USE  ')).toBe('pre-tool-use');
    expect(normalizeHookEventName('PreToolUse')).toBe('pre-tool-use');
    expect(normalizeHookEventName('Stop')).toBe('stop');
    expect(normalizeHookEventName('unknown-event')).toBeNull();
    expect(normalizeHookEventName('')).toBeNull();
  });

  it('dispatches session-start, SessionStart, and hookEventName fallback from stdin', async () => {
    const tempDir = await createTempDir();
    const dataDir = await createTempDir();

    const direct = await runHookFromRawInput('SessionStart', JSON.stringify({ cwd: tempDir }), {
      dataDir,
    });
    const parsedDirect = JSON.parse(direct.stdout) as {
      injectSteps?: Array<{ systemMessage?: { systemMessage?: string } }>;
    };
    expect(parsedDirect.injectSteps?.[0]?.systemMessage?.systemMessage).toContain(
      'Workspace phase:',
    );

    const fallback = await runHookFromRawInput(
      undefined,
      JSON.stringify({ cwd: tempDir, hookEventName: 'SessionStart' }),
      { dataDir },
    );
    const parsedFallback = JSON.parse(fallback.stdout) as {
      injectSteps?: Array<{ systemMessage?: { systemMessage?: string } }>;
    };
    expect(parsedFallback.injectSteps?.[0]?.systemMessage?.systemMessage).toContain(
      'Workspace phase:',
    );
  });

  it('dispatches pre-tool-use and stop events cleanly', async () => {
    const tempDir = await createTempDir();
    const dataDir = await createTempDir();

    const destructive = await runHookFromRawInput(
      'pre-tool-use',
      JSON.stringify({
        cwd: tempDir,
        toolCall: { name: 'run_command', args: { CommandLine: 'git clean -fd' } },
      }),
      { dataDir },
    );
    expect(JSON.parse(destructive.stdout)).toMatchObject({ decision: 'force_ask' });

    const safe = await runHookFromRawInput(
      'PreToolUse',
      JSON.stringify({
        cwd: tempDir,
        toolCall: { name: 'run_command', args: { CommandLine: 'npm test' } },
      }),
      { dataDir },
    );
    expect(JSON.parse(safe.stdout)).toEqual({ decision: 'allow' });

    const stop = await runHookFromRawInput(
      'stop',
      JSON.stringify({ cwd: tempDir, executionNum: 1 }),
      { dataDir },
    );
    expect(JSON.parse(stop.stdout)).toEqual({ decision: 'allow' });
  });

  it('handles malformed JSON stdin, unknown events, and handler exceptions fail-open', async () => {
    const unknown = await runHookFromRawInput('bad-event', '{not-json');
    expect(unknown.stdout).toBe('{}');
    expect(unknown.stderr).toContain('Invalid JSON stdin');
    expect(unknown.stderr).toContain('Unknown event');

    vi.spyOn(hookHandlers, 'handlePreToolUse').mockRejectedValueOnce(new Error('boom'));
    const errored = await runHookFromRawInput('PreToolUse', '{}');
    expect(errored.stdout).toBe('{"decision":"allow"}');
    expect(errored.stderr).toContain('Hook error (pre-tool-use): Error: boom');
  });
});
