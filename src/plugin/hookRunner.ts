import {
  type CommonHookInput,
  handlePreToolUse,
  handleSessionStart,
  handleStop,
  type PreToolUseInput,
  type StopInput,
} from '../core/plugin/hookHandlers';

export type NormalizedHookEvent = 'session-start' | 'pre-tool-use' | 'stop';

/**
 * Normalizes CLI event names and Antigravity `hookEventName` values (`SessionStart`, `PreToolUse`, `Stop`).
 */
export function normalizeHookEventName(rawEvent?: string): NormalizedHookEvent | null {
  if (typeof rawEvent !== 'string') {
    return null;
  }
  const normalized = rawEvent.trim().toLowerCase();
  if (normalized === 'session-start' || normalized === 'sessionstart') {
    return 'session-start';
  }
  if (normalized === 'pre-tool-use' || normalized === 'pretooluse') {
    return 'pre-tool-use';
  }
  if (normalized === 'stop') {
    return 'stop';
  }
  return null;
}

/**
 * Executes a VibeGuard hook handler from raw CLI event name and stdin JSON payload.
 */
export async function runHookFromRawInput(
  eventArg: string | undefined,
  rawStdin: string,
  options?: { dataDir?: string },
): Promise<{ stdout: string; stderr?: string }> {
  const stderrLines: string[] = [];
  let parsed: Record<string, unknown> = {};

  if (rawStdin.trim().length > 0) {
    try {
      const candidate: unknown = JSON.parse(rawStdin);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate as Record<string, unknown>;
      }
    } catch (error: unknown) {
      stderrLines.push(`[VibeGuard hookRunner] Invalid JSON stdin: ${String(error)}`);
    }
  }

  const stdinEvent = typeof parsed.hookEventName === 'string' ? parsed.hookEventName : undefined;
  const event = normalizeHookEventName(eventArg) ?? normalizeHookEventName(stdinEvent);

  if (!event) {
    stderrLines.push(`[VibeGuard hookRunner] Unknown event: ${eventArg ?? stdinEvent ?? ''}`);
    return {
      stdout: '{}',
      ...(stderrLines.length > 0 ? { stderr: stderrLines.join('\n') } : {}),
    };
  }

  try {
    if (event === 'session-start') {
      const result = await handleSessionStart(parsed as CommonHookInput, options);
      return {
        stdout: JSON.stringify(result),
        ...(stderrLines.length > 0 ? { stderr: stderrLines.join('\n') } : {}),
      };
    }

    if (event === 'pre-tool-use') {
      const result = await handlePreToolUse(parsed as PreToolUseInput, options);
      return {
        stdout: JSON.stringify(result),
        ...(stderrLines.length > 0 ? { stderr: stderrLines.join('\n') } : {}),
      };
    }

    const result = await handleStop(parsed as StopInput, options);
    return {
      stdout: JSON.stringify(result),
      ...(stderrLines.length > 0 ? { stderr: stderrLines.join('\n') } : {}),
    };
  } catch (error: unknown) {
    stderrLines.push(`[VibeGuard hookRunner] Hook error (${event}): ${String(error)}`);
    const fallback = event === 'session-start' ? '{}' : JSON.stringify({ decision: 'allow' });
    return {
      stdout: fallback,
      stderr: stderrLines.join('\n'),
    };
  }
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  const eventArg = process.argv[2];
  const rawStdin = await readStdin();
  const { stdout, stderr } = await runHookFromRawInput(eventArg, rawStdin);
  if (stderr) {
    process.stderr.write(`${stderr}\n`);
  }
  process.stdout.write(`${stdout}\n`);
}

if (typeof require !== 'undefined' && require.main === module) {
  void main();
}
