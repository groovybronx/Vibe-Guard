import { stat } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  atomicWriteFile,
  readFileIfExists,
  resolveCanonicalPath,
  withFileLock,
} from '../fs/fsHelpers';

export interface WorkspaceRegistry {
  activeWorkspace?: string;
  recentWorkspaces: string[];
  userSelectedWorkspaces: string[];
  updatedAt: number;
}

interface RawWorkspaceRegistry {
  activeWorkspace?: string | number | boolean | null;
  recentWorkspaces?: Array<string | number | boolean | null>;
  userSelectedWorkspaces?: Array<string | number | boolean | null>;
  updatedAt?: number | string | boolean | null;
}

const REGISTRY_FILE_NAME = 'workspaces.json';
const MAX_RECENT_WORKSPACES = 10;

function isValidDataDirValue(value: string | undefined): value is string {
  if (!value) {
    return false;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && !trimmed.startsWith('${');
}

/**
 * Resolves the persistent plugin data directory from CLI args (`--data-dir=...`),
 * `PLUGIN_DATA` env var, or a user-scoped cache directory (`~/.cache/vibeguard`,
 * falling back to a uid-scoped temp directory when `homedir` is unavailable).
 */
export function resolvePluginDataDir(
  argv: readonly string[] = process.argv,
  env: NodeJS.ProcessEnv = process.env,
  options?: { homedir?: () => string; tmpdir?: () => string; getUid?: () => number },
): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg.startsWith('--data-dir=')) {
      const candidate = arg.slice('--data-dir='.length);
      if (isValidDataDirValue(candidate)) {
        return path.resolve(candidate.trim());
      }
    } else if (arg === '--data-dir') {
      const candidate = argv[i + 1];
      if (isValidDataDirValue(candidate)) {
        return path.resolve(candidate.trim());
      }
    }
  }

  if (isValidDataDirValue(env.PLUGIN_DATA)) {
    return path.resolve(env.PLUGIN_DATA.trim());
  }

  try {
    const home = (options?.homedir ?? os.homedir)().trim();
    if (home.length > 0) {
      return path.join(home, '.cache', 'vibeguard');
    }
  } catch {
    // Fall through to uid-scoped temp directory when homedir is unavailable.
  }

  const rawUid = options?.getUid
    ? String(options.getUid())
    : typeof process.getuid === 'function'
      ? String(process.getuid())
      : env.USER || env.USERNAME || 'user';
  const safeUid = rawUid.replace(/[^A-Za-z0-9._-]/g, '') || 'user';
  const tmpBase = (options?.tmpdir ?? os.tmpdir)();
  return path.join(tmpBase, `vibeguard-plugin-data-${safeUid}`);
}

/**
 * Compares two directory paths after resolving symlinks so symlinked plugin
 * directories match their source directories reliably.
 */
export async function isSameDirectory(dirA: string, dirB: string): Promise<boolean> {
  if (!dirA.trim() || !dirB.trim()) {
    return false;
  }
  const [canonA, canonB] = await Promise.all([
    resolveCanonicalPath(dirA),
    resolveCanonicalPath(dirB),
  ]);
  return canonA === canonB;
}

/**
 * Checks whether `candidate` points to the VibeGuard plugin bundle directory itself.
 */
export async function isPluginDirectory(candidate: string, pluginRoot?: string): Promise<boolean> {
  const roots = [pluginRoot, process.env.PLUGIN_ROOT]
    .map((v) => v?.trim() ?? '')
    .filter((v) => v.length > 0 && !v.startsWith('${'));

  for (const root of roots) {
    if (await isSameDirectory(candidate, root)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns `true` when `dirPath` exists on disk and is a directory.
 */
export async function isExistingDirectory(dirPath: string): Promise<boolean> {
  if (!dirPath.trim()) {
    return false;
  }
  try {
    const info = await stat(dirPath);
    return info.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Loads `<dataDir>/workspaces.json` and prunes directories that no longer exist.
 */
export async function loadWorkspaceRegistry(dataDir: string): Promise<WorkspaceRegistry> {
  const filePath = path.join(dataDir, REGISTRY_FILE_NAME);
  try {
    const raw = await readFileIfExists(filePath);
    if (raw === null) {
      return { recentWorkspaces: [], userSelectedWorkspaces: [], updatedAt: 0 };
    }
    const parsed = JSON.parse(raw) as RawWorkspaceRegistry | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { recentWorkspaces: [], userSelectedWorkspaces: [], updatedAt: 0 };
    }

    const rawRecent = Array.isArray(parsed.recentWorkspaces)
      ? parsed.recentWorkspaces.filter(
          (v): v is string => typeof v === 'string' && v.trim().length > 0,
        )
      : [];

    const existingRecent: string[] = [];
    for (const candidate of rawRecent) {
      const resolved = path.resolve(candidate);
      if (!existingRecent.includes(resolved) && (await isExistingDirectory(resolved))) {
        existingRecent.push(resolved);
      }
    }

    const rawUserSelected = Array.isArray(parsed.userSelectedWorkspaces)
      ? parsed.userSelectedWorkspaces.filter(
          (v): v is string => typeof v === 'string' && v.trim().length > 0,
        )
      : [];

    const existingUserSelected: string[] = [];
    for (const candidate of rawUserSelected) {
      const resolved = path.resolve(candidate);
      if (!existingUserSelected.includes(resolved) && (await isExistingDirectory(resolved))) {
        existingUserSelected.push(resolved);
      }
    }

    let activeWorkspace: string | undefined;
    if (typeof parsed.activeWorkspace === 'string' && parsed.activeWorkspace.trim().length > 0) {
      const resolvedActive = path.resolve(parsed.activeWorkspace);
      if (await isExistingDirectory(resolvedActive)) {
        activeWorkspace = resolvedActive;
      }
    }
    if (!activeWorkspace && existingRecent.length > 0) {
      activeWorkspace = existingRecent[0];
    }

    const updatedAt = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0;
    return {
      activeWorkspace,
      recentWorkspaces: existingRecent,
      userSelectedWorkspaces: existingUserSelected,
      updatedAt,
    };
  } catch {
    return { recentWorkspaces: [], userSelectedWorkspaces: [], updatedAt: 0 };
  }
}

/**
 * Persists `workspacePath` as the active workspace in `<dataDir>/workspaces.json`
 * atomically under a lockfile unless it points to the plugin directory itself or does not exist.
 */
export async function recordActiveWorkspace(
  dataDir: string,
  workspacePath: string,
  options?: { pluginRoot?: string },
): Promise<WorkspaceRegistry> {
  if (!workspacePath.trim()) {
    return loadWorkspaceRegistry(dataDir);
  }

  const resolved = path.resolve(workspacePath);
  if (!(await isExistingDirectory(resolved))) {
    return loadWorkspaceRegistry(dataDir);
  }
  if (await isPluginDirectory(resolved, options?.pluginRoot)) {
    return loadWorkspaceRegistry(dataDir);
  }

  const filePath = path.join(dataDir, REGISTRY_FILE_NAME);
  return withFileLock(filePath, async () => {
    const current = await loadWorkspaceRegistry(dataDir);
    const recentWorkspaces = [
      resolved,
      ...current.recentWorkspaces.filter((item) => item !== resolved),
    ].slice(0, MAX_RECENT_WORKSPACES);

    const next: WorkspaceRegistry = {
      activeWorkspace: resolved,
      recentWorkspaces,
      userSelectedWorkspaces: current.userSelectedWorkspaces,
      updatedAt: Date.now(),
    };

    await atomicWriteFile(filePath, JSON.stringify(next, null, 2));
    return next;
  });
}

/**
 * Persists a human-selected cold-start workspace in `userSelectedWorkspaces`
 * without promoting it into `activeWorkspace` or `recentWorkspaces` (trusted roots).
 */
export async function recordUserSelectedWorkspace(
  dataDir: string,
  workspacePath: string,
  options?: { pluginRoot?: string },
): Promise<WorkspaceRegistry> {
  if (!workspacePath.trim()) {
    return loadWorkspaceRegistry(dataDir);
  }

  const resolved = path.resolve(workspacePath);
  if (!(await isExistingDirectory(resolved))) {
    return loadWorkspaceRegistry(dataDir);
  }
  if (await isPluginDirectory(resolved, options?.pluginRoot)) {
    return loadWorkspaceRegistry(dataDir);
  }

  const filePath = path.join(dataDir, REGISTRY_FILE_NAME);
  return withFileLock(filePath, async () => {
    const current = await loadWorkspaceRegistry(dataDir);
    const userSelectedWorkspaces = [
      resolved,
      ...current.userSelectedWorkspaces.filter((item) => item !== resolved),
    ].slice(0, MAX_RECENT_WORKSPACES);

    const next: WorkspaceRegistry = {
      activeWorkspace: current.activeWorkspace,
      recentWorkspaces: current.recentWorkspaces,
      userSelectedWorkspaces,
      updatedAt: Date.now(),
    };

    await atomicWriteFile(filePath, JSON.stringify(next, null, 2));
    return next;
  });
}
