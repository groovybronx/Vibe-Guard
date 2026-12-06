import { randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import {
  access,
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import * as path from 'node:path';

interface NodeFsError {
  code?: string;
  message?: string;
}

/**
 * Returns `true` when an FS error indicates the target path (or parent segment) does not exist.
 */
export function isEnoentError(
  error: Error | NodeFsError | string | number | boolean | null | undefined,
): boolean {
  if (error !== null && typeof error === 'object') {
    const code = (error as NodeFsError).code;
    return code === 'ENOENT' || code === 'ENOTDIR';
  }
  return false;
}

/**
 * Checks whether a path exists on disk.
 * Returns `false` for missing paths (`ENOENT` / `ENOTDIR`) and rethrows unexpected I/O errors
 * (such as permission denials `EACCES` or `EBUSY`) so callers never misinterpret them as missing files.
 */
export async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch (error) {
    if (isEnoentError(error as Error)) {
      return false;
    }
    throw error;
  }
}

/**
 * Reads a UTF-8 file when it exists, returning `null` ONLY on `ENOENT` / `ENOTDIR`.
 * Rethrows permission, directory, or lock errors (`EACCES`, `EISDIR`, `EBUSY`) to prevent
 * callers from accidentally overwriting unreadable files.
 */
export async function readFileIfExists(targetPath: string): Promise<string | null> {
  try {
    return await readFile(targetPath, 'utf8');
  } catch (error) {
    if (isEnoentError(error as Error)) {
      return null;
    }
    throw error;
  }
}

/**
 * Resolves a path canonically via `realpath`, falling back to `path.resolve` if it does not exist.
 */
export async function resolveCanonicalPath(dirPath: string): Promise<string> {
  const resolved = path.resolve(dirPath);
  try {
    return await realpath(resolved);
  } catch {
    return resolved;
  }
}

/**
 * Returns `true` when `candidatePath` resolves canonically to `rootDir` or a descendant inside `rootDir`.
 */
export async function isPathWithinDirectory(
  candidatePath: string,
  rootDir: string,
): Promise<boolean> {
  if (!candidatePath.trim() || !rootDir.trim()) {
    return false;
  }
  const [canonCandidate, canonRoot] = await Promise.all([
    resolveCanonicalPath(candidatePath),
    resolveCanonicalPath(rootDir),
  ]);
  if (canonCandidate === canonRoot) {
    return true;
  }
  const rel = path.relative(canonRoot, canonCandidate);
  return rel.length > 0 && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Safely reads a workspace-relative UTF-8 file up to `maxBytes`:
 * rejects symlinks and path traversal outside `workspaceRoot`, checks size before opening,
 * opens with `O_NOFOLLOW`, verifies inode identity, and bounds the read.
 * Returns `null` for missing files, symlinks, non-regular files, oversized files, or out-of-root paths.
 * Rethrows unexpected I/O errors such as `EACCES` / `EPERM`.
 */
export async function readBoundedWorkspaceFile(
  workspaceRoot: string,
  relPath: string,
  maxBytes: number,
): Promise<string | null> {
  if (!relPath || path.isAbsolute(relPath)) {
    return null;
  }
  const candidatePath = path.resolve(workspaceRoot, relPath);
  if (!(await isPathWithinDirectory(candidatePath, workspaceRoot))) {
    return null;
  }

  let lst;
  try {
    lst = await lstat(candidatePath);
  } catch (error) {
    if (isEnoentError(error as Error)) {
      return null;
    }
    throw error;
  }

  if (lst.isSymbolicLink() || !lst.isFile() || lst.size > maxBytes) {
    return null;
  }

  const noFollowFlag = fsConstants.O_NOFOLLOW ?? 0;
  let handle;
  try {
    handle = await open(candidatePath, fsConstants.O_RDONLY | noFollowFlag);
  } catch (error) {
    const code = (error as NodeFsError).code;
    if (isEnoentError(error as Error) || code === 'ELOOP') {
      return null;
    }
    throw error;
  }

  try {
    const st = await handle.stat();
    if (!st.isFile() || st.ino !== lst.ino || st.dev !== lst.dev || st.size > maxBytes) {
      return null;
    }

    const buffer = Buffer.allocUnsafe(maxBytes + 1);
    let totalBytes = 0;
    while (totalBytes <= maxBytes) {
      const { bytesRead } = await handle.read(
        buffer,
        totalBytes,
        maxBytes + 1 - totalBytes,
        totalBytes,
      );
      if (bytesRead === 0) {
        break;
      }
      totalBytes += bytesRead;
    }
    if (totalBytes > maxBytes) {
      return null;
    }
    return buffer.subarray(0, totalBytes).toString('utf8');
  } finally {
    await handle.close();
  }
}

/**
 * Writes a UTF-8 file atomically via a sibling temporary file + `rename` so concurrent
 * readers never observe partial/truncated JSON content.
 */
export async function atomicWriteFile(targetPath: string, content: string): Promise<void> {
  const dir = path.dirname(targetPath);
  await mkdir(dir, { recursive: true });
  const suffix = `${process.pid}.${randomBytes(4).toString('hex')}`;
  const tmpPath = `${targetPath}.${suffix}.tmp`;
  try {
    await writeFile(tmpPath, content, 'utf8');
    await rename(tmpPath, targetPath);
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Serializes cross-process read-modify-write operations on `targetPath` using an exclusive
 * lockfile (`${targetPath}.lock`) with bounded retries and stale-lock eviction.
 */
export async function withFileLock<T>(
  targetPath: string,
  operation: () => Promise<T>,
  options?: { maxRetries?: number; retryDelayMs?: number; staleMs?: number },
): Promise<T> {
  const maxRetries = options?.maxRetries ?? 25;
  const retryDelayMs = options?.retryDelayMs ?? 20;
  const staleMs = options?.staleMs ?? 10_000;
  const lockPath = `${targetPath}.lock`;

  await mkdir(path.dirname(targetPath), { recursive: true });

  const ownerToken = randomBytes(16).toString('hex');
  let lockHandle: Awaited<ReturnType<typeof open>> | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      lockHandle = await open(lockPath, 'wx');
      await lockHandle.writeFile(ownerToken, 'utf8');
      break;
    } catch (error) {
      if (lockHandle) {
        await lockHandle.close().catch(() => undefined);
        lockHandle = null;
      }
      const code = (error as NodeFsError).code;
      if (code !== 'EEXIST') {
        throw error;
      }

      try {
        const info = await stat(lockPath);
        if (Date.now() - info.mtimeMs > staleMs) {
          await unlink(lockPath).catch(() => undefined);
          if (attempt < maxRetries) {
            continue;
          }
        }
      } catch (statError) {
        if (isEnoentError(statError as Error) && attempt < maxRetries) {
          continue;
        }
      }

      if (attempt === maxRetries) {
        throw new Error(`Timed out waiting for file lock: ${lockPath}`);
      }
      await sleepMs(retryDelayMs + Math.floor(Math.random() * retryDelayMs));
    }
  }

  if (!lockHandle) {
    throw new Error(`Timed out waiting for file lock: ${lockPath}`);
  }

  // Keep the lock mtime fresh while the holder is actively running
  const heartbeatMs = Math.max(10, Math.floor(staleMs / 2));
  const heartbeat = setInterval(() => {
    void lockHandle?.utimes(new Date(), new Date()).catch(() => undefined);
  }, heartbeatMs);

  try {
    return await operation();
  } finally {
    clearInterval(heartbeat);
    await lockHandle.close().catch(() => undefined);
    const currentOwner = await readFile(lockPath, 'utf8').catch(() => null);
    if (currentOwner === ownerToken) {
      await unlink(lockPath).catch(() => undefined);
    }
  }
}

/**
 * Strips single-line (`//`), multi-line (`/* ... *\/`) comments and trailing commas from JSONC
 * while preserving string literals verbatim (so URLs like `https://...` remain intact).
 */
export function stripJsonc(raw: string): string {
  let withoutComments = '';
  let inString = false;
  let escaped = false;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i] ?? '';
    const next = raw[i + 1] ?? '';

    if (inString) {
      withoutComments += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      withoutComments += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < raw.length && raw[i] !== '\n' && raw[i] !== '\r') {
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) {
        i += 1;
      }
      i += 2;
      continue;
    }

    withoutComments += ch;
    i += 1;
  }

  // Remove trailing commas before closing `}` or `]` outside strings.
  let cleaned = '';
  inString = false;
  escaped = false;
  for (let idx = 0; idx < withoutComments.length; idx += 1) {
    const ch = withoutComments[idx] ?? '';
    if (inString) {
      cleaned += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let lookahead = idx + 1;
      while (lookahead < withoutComments.length && /\s/.test(withoutComments[lookahead] ?? '')) {
        lookahead += 1;
      }
      const nextToken = withoutComments[lookahead];
      if (nextToken === '}' || nextToken === ']') {
        continue;
      }
    }
    cleaned += ch;
  }

  return cleaned;
}
