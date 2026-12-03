import {
  type CommonHookInput,
  handlePreToolUse,
  handleSessionStart,
  handleStop,
  type PreToolUseInput,
  type StopInput,
} from '../core/plugin/hookHandlers';

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  const eventArg = process.argv[2] ?? '';
  const raw = await readStdin();

  let parsed: Record<string, unknown> = {};
  if (raw.trim().length > 0) {
    try {
      const candidate: unknown = JSON.parse(raw);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate as Record<string, unknown>;
      }
    } catch (error: unknown) {
      process.stderr.write(`[VibeGuard hookRunner] Invalid JSON stdin: ${String(error)}\n`);
    }
  }

  try {
    if (eventArg === 'session-start') {
      const result = await handleSessionStart(parsed as CommonHookInput);
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return;
    }

    if (eventArg === 'pre-tool-use') {
      const result = await handlePreToolUse(parsed as PreToolUseInput);
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return;
    }

    if (eventArg === 'stop') {
      const result = await handleStop(parsed as StopInput);
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return;
    }

    process.stderr.write(`[VibeGuard hookRunner] Unknown event: ${eventArg}\n`);
    process.stdout.write('{}\n');
  } catch (error: unknown) {
    process.stderr.write(`[VibeGuard hookRunner] Hook error (${eventArg}): ${String(error)}\n`);
    const fallback = eventArg === 'session-start' ? '{}' : JSON.stringify({ decision: 'allow' });
    process.stdout.write(`${fallback}\n`);
  }
}

void main();
