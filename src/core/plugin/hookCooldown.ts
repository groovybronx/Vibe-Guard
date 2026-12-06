import { atomicWriteFile, readFileIfExists, withFileLock } from '../fs/fsHelpers';

export const DEFAULT_AUTOSNAPSHOT_COOLDOWN_MS = 120_000;
export const DEFAULT_REMINDER_COOLDOWN_MS = 3_600_000;

async function readCooldownState(stateFilePath: string): Promise<Record<string, number>> {
  try {
    const raw = await readFileIfExists(stateFilePath);
    if (raw === null) {
      return {};
    }
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const sanitized: Record<string, number> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'number' && Number.isFinite(value)) {
          sanitized[key] = value;
        }
      }
      return sanitized;
    }
  } catch {
    // Corrupted cooldown file starts fresh.
  }
  return {};
}

async function claimCooldownSlot(
  stateFilePath: string,
  workspaceRoot: string,
  cooldownMs: number,
  now: number,
): Promise<{ claimed: boolean; previousTimestamp: number | null }> {
  return withFileLock(stateFilePath, async () => {
    const lastByRoot = await readCooldownState(stateFilePath);
    const lastAt = typeof lastByRoot[workspaceRoot] === 'number' ? lastByRoot[workspaceRoot] : null;
    if (lastAt !== null && now - lastAt < cooldownMs) {
      return { claimed: false, previousTimestamp: lastAt };
    }
    lastByRoot[workspaceRoot] = now;
    await atomicWriteFile(stateFilePath, JSON.stringify(lastByRoot));
    return { claimed: true, previousTimestamp: lastAt };
  });
}

async function releaseCooldownSlot(
  stateFilePath: string,
  workspaceRoot: string,
  claimedAt: number,
  previousTimestamp: number | null,
): Promise<void> {
  await withFileLock(stateFilePath, async () => {
    const lastByRoot = await readCooldownState(stateFilePath);
    if (lastByRoot[workspaceRoot] !== claimedAt) {
      return;
    }
    if (previousTimestamp === null) {
      delete lastByRoot[workspaceRoot];
    } else {
      lastByRoot[workspaceRoot] = previousTimestamp;
    }
    await atomicWriteFile(stateFilePath, JSON.stringify(lastByRoot));
  });
}

/**
 * Executes `action` at most once per `cooldownMs` for `workspaceRoot`,
 * releasing the claimed slot if `action` throws or reports `committed: false`.
 */
export async function withCooldownSlot<T>(params: {
  stateFilePath: string;
  workspaceRoot: string;
  cooldownMs: number;
  now: number;
  action: () => Promise<{ committed: boolean; result: T }>;
  skippedResult: T;
}): Promise<T> {
  const { stateFilePath, workspaceRoot, cooldownMs, now, action, skippedResult } = params;
  let claim: { claimed: boolean; previousTimestamp: number | null } = {
    claimed: false,
    previousTimestamp: null,
  };
  let committed = false;
  try {
    claim = await claimCooldownSlot(stateFilePath, workspaceRoot, cooldownMs, now);
    if (!claim.claimed) {
      return skippedResult;
    }
    const outcome = await action();
    committed = outcome.committed;
    return outcome.result;
  } finally {
    if (claim.claimed && !committed) {
      await releaseCooldownSlot(stateFilePath, workspaceRoot, now, claim.previousTimestamp).catch(
        () => undefined,
      );
    }
  }
}
