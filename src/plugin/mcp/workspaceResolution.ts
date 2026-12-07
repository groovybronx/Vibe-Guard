import { realpath } from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CockpitActionResult, CockpitSnapshot } from '../../core/cockpit/cockpitService';
import { isPathWithinDirectory, resolveCanonicalPath } from '../../core/fs/fsHelpers';
import { DEFAULT_OVERSIZED_FILE_LINES } from '../../core/hygiene/codeHygiene';
import {
  isExistingDirectory,
  isPluginDirectory,
  isSameDirectory,
  loadWorkspaceRegistry,
  recordActiveWorkspace,
  recordUserSelectedWorkspace,
} from '../../core/plugin/workspaceStore';
import type { ExternalToolsStatus } from '../../core/setup/hooksGuard';
import { STACK_PROFILES } from '../../core/stacks/stackRegistry';

export interface CockpitToolPayload extends CockpitSnapshot {
  workspaceResolved: boolean;
  availableWorkspaces: string[];
  errorMessage?: string;
}

export interface CockpitActionToolPayload extends Omit<CockpitActionResult, 'snapshot'> {
  workspaceResolved: boolean;
  availableWorkspaces: string[];
  snapshot: CockpitToolPayload;
}

const SENSITIVE_HOME_SEGMENTS = new Set([
  '.ssh',
  '.aws',
  '.gnupg',
  '.config',
  '.kube',
  '.gemini',
  '.npm',
  '.git',
  'library',
  '.docker',
  '.local',
  '.password-store',
  '.pki',
  '.netrc',
]);

/**
 * Checks whether a candidate path resides inside a sensitive home subdirectory.
 */
export async function isSensitiveHomePath(
  candidatePath: string,
  homeDir: string,
): Promise<boolean> {
  try {
    const [canonHome, canonCandidate] = await Promise.all([
      realpath(path.resolve(homeDir)),
      realpath(path.resolve(candidatePath)),
    ]);
    const rel = path.relative(canonHome, canonCandidate);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      return false;
    }
    return rel.split(path.sep).some((seg) => SENSITIVE_HOME_SEGMENTS.has(seg.toLowerCase()));
  } catch {
    return false;
  }
}

/**
 * Validates a user-selected directory from the Cockpit UI against `homeDir` boundaries.
 */
export async function validateUserSelectedHomeWorkspace(
  candidatePath: string,
  homeDir: string,
): Promise<{ allowed: boolean; canonicalPath?: string; reason?: string }> {
  let canonHome: string;
  let canonCandidate: string;
  try {
    [canonHome, canonCandidate] = await Promise.all([
      realpath(path.resolve(homeDir)),
      realpath(path.resolve(candidatePath)),
    ]);
  } catch {
    return {
      allowed: false,
      reason: 'Requested workspacePath could not be resolved on disk.',
    };
  }

  if (canonCandidate === canonHome) {
    return {
      allowed: false,
      reason:
        'Home directory root cannot be selected as a VibeGuard workspace; pick a project subfolder.',
    };
  }

  const rel = path.relative(canonHome, canonCandidate);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return {
      allowed: false,
      reason: 'Requested workspacePath must be a project directory inside your home directory.',
    };
  }

  const segments = rel.split(path.sep);
  if (segments.some((seg) => SENSITIVE_HOME_SEGMENTS.has(seg.toLowerCase()))) {
    return {
      allowed: false,
      reason: 'Sensitive hidden directory cannot be selected as a VibeGuard workspace.',
    };
  }

  return { allowed: true, canonicalPath: canonCandidate };
}

/**
 * Builds a safe fallback payload when no workspace could be resolved.
 */
export function buildUnresolvedSnapshot(
  availableWorkspaces: string[],
  externalTools: ExternalToolsStatus,
  errorMessage?: string,
): CockpitToolPayload {
  return {
    workspaceRoot: '',
    projectName: 'No active workspace',
    phase: 'empty-folder',
    stacks: ['Generic'],
    docHealth: {
      phase: 'empty-folder',
      isGitRepo: false,
      hasEditorConfig: false,
      hasLefthook: false,
      stacks: {
        primary: STACK_PROFILES.generic,
        all: [STACK_PROFILES.generic],
        isPolyglot: false,
      },
      docs: {
        'PRD.md': { fileName: 'PRD.md', status: 'missing', lineCount: 0 },
        'ARCHITECTURE.md': { fileName: 'ARCHITECTURE.md', status: 'missing', lineCount: 0 },
        'README.md': { fileName: 'README.md', status: 'missing', lineCount: 0 },
        'AGENTS.md': { fileName: 'AGENTS.md', status: 'missing', lineCount: 0 },
        'CHANGELOG.md': { fileName: 'CHANGELOG.md', status: 'missing', lineCount: 0 },
      },
      prdProgress: {
        total: 0,
        done: 0,
        percent: 0,
        milestones: [],
        nextTask: null,
      },
      activePlanPath: null,
      activePlanWarnings: [],
      structureWarningsCount: 0,
      codeHygiene: {
        oversizedFiles: [],
        scannedFiles: 0,
        truncated: false,
        thresholdLines: DEFAULT_OVERSIZED_FILE_LINES,
      },
    },
    isGitRepo: false,
    hasRemoteOrigin: false,
    hasDependabot: false,
    blastRadius: null,
    snapshots: [],
    externalTools,
    setupActions: [],
    setupCards: [],
    workspaceResolved: false,
    availableWorkspaces,
    ...(errorMessage ? { errorMessage } : {}),
  };
}

/**
 * Formats a concise plain-text summary of the Cockpit snapshot for MCP text responses.
 */
export function formatSnapshotSummary(snap: CockpitToolPayload): string {
  if (!snap.workspaceResolved) {
    const header = snap.errorMessage
      ? `VibeGuard Cockpit — ${snap.errorMessage}`
      : 'VibeGuard Cockpit — No active workspace detected.';
    const known =
      snap.availableWorkspaces.length > 0
        ? `Known workspaces: ${snap.availableWorkspaces.join(', ')}`
        : 'Pass `workspacePath` or select a workspace folder in the Cockpit UI.';
    return `${header}\n${known}`;
  }
  const blast = snap.blastRadius
    ? `${snap.blastRadius.level} (${snap.blastRadius.changedFiles} files, +${snap.blastRadius.addedLines}/-${snap.blastRadius.deletedLines})`
    : 'Git inactive';
  const prd = snap.docHealth.prdProgress;
  const prdText = prd.total > 0 ? `${prd.done}/${prd.total} (${prd.percent}%)` : 'No PRD.md';
  const summaryLines = [
    `VibeGuard Cockpit — ${snap.projectName} (${snap.workspaceRoot})`,
    `Phase: ${snap.phase} | Stacks: ${snap.stacks.join(', ')}`,
    `PRD: ${prdText}${prd.nextTask ? ` | Next: ${prd.nextTask}` : ''}`,
    `Blast Radius: ${blast} | Snapshots: ${snap.snapshots.length}`,
    `Pending Setup Actions: ${snap.setupActions.length}`,
  ];
  if ((snap.docHealth.structureWarningsCount ?? 0) > 0) {
    summaryLines.push(`Doc warnings: ${snap.docHealth.structureWarningsCount}`);
  }
  const oversizedCount = snap.docHealth.codeHygiene?.oversizedFiles.length ?? 0;
  if (oversizedCount > 0) {
    const threshold = snap.docHealth.codeHygiene?.thresholdLines ?? DEFAULT_OVERSIZED_FILE_LINES;
    summaryLines.push(`Code hygiene: ${oversizedCount} oversized file(s) (>${threshold} LOC)`);
  }
  return summaryLines.join('\n');
}

/**
 * Converts a `file://` MCP root URI to a local filesystem path.
 */
export function parseRootUriToPath(uri: string): string | null {
  if (!uri.startsWith('file://')) {
    return null;
  }
  try {
    return fileURLToPath(uri);
  } catch {
    return null;
  }
}

function isFilesystemRoot(dirPath: string): boolean {
  const resolved = path.resolve(dirPath);
  return path.dirname(resolved) === resolved;
}

export interface ResolveWorkspaceContextParams {
  requested?: string;
  defaultWorkspace?: string;
  dataDir: string;
  pluginRoot: string;
  homeDir: string;
  collectMcpRoots: () => Promise<string[]>;
  allowUserSelectedPath?: boolean;
  allowExactUserSelectedMatch?: boolean;
}

/**
 * Resolves the active workspace path using trusted MCP roots, persisted registry,
 * and optional user-selected home subdirectories.
 */
export async function resolveWorkspaceContext(params: ResolveWorkspaceContextParams): Promise<{
  workspaceRoot: string | null;
  availableWorkspaces: string[];
  rejectionReason?: string;
}> {
  const {
    requested,
    defaultWorkspace,
    dataDir,
    pluginRoot,
    homeDir,
    collectMcpRoots,
    allowUserSelectedPath,
    allowExactUserSelectedMatch,
  } = params;

  const [mcpRoots, registry] = await Promise.all([
    collectMcpRoots(),
    loadWorkspaceRegistry(dataDir),
  ]);

  const registryWorkspaces: string[] = [];
  for (const candidate of [registry.activeWorkspace, ...registry.recentWorkspaces]) {
    if (!candidate) {
      continue;
    }
    const resolved = path.resolve(candidate);
    if (
      !(await isPluginDirectory(resolved, pluginRoot)) &&
      !registryWorkspaces.includes(resolved)
    ) {
      registryWorkspaces.push(resolved);
    }
  }

  const userSelectedWorkspaces: string[] = [];
  for (const candidate of registry.userSelectedWorkspaces) {
    if (!candidate) {
      continue;
    }
    const resolved = path.resolve(candidate);
    if (
      !(await isPluginDirectory(resolved, pluginRoot)) &&
      !userSelectedWorkspaces.includes(resolved)
    ) {
      userSelectedWorkspaces.push(resolved);
    }
  }

  const availableWorkspaces: string[] = [];
  const addAvailable = (candidate: string | undefined): void => {
    if (!candidate) {
      return;
    }
    const resolved = path.resolve(candidate);
    if (!availableWorkspaces.includes(resolved)) {
      availableWorkspaces.push(resolved);
    }
  };

  const trustedRoots: string[] = [];
  const addTrustedRoot = (candidate: string | undefined): void => {
    if (!candidate) {
      return;
    }
    const resolved = path.resolve(candidate);
    if (!trustedRoots.includes(resolved)) {
      trustedRoots.push(resolved);
    }
  };

  for (const r of mcpRoots) {
    addAvailable(r);
    addTrustedRoot(r);
  }
  for (const r of registryWorkspaces) {
    addAvailable(r);
    addTrustedRoot(r);
  }
  if (defaultWorkspace) {
    const resolvedDefault = path.resolve(defaultWorkspace);
    if (await isExistingDirectory(resolvedDefault)) {
      addAvailable(resolvedDefault);
      addTrustedRoot(resolvedDefault);
    }
  }
  if (allowUserSelectedPath === true || allowExactUserSelectedMatch === true) {
    for (const r of userSelectedWorkspaces) {
      addAvailable(r);
    }
  }

  let selected: string | null = null;

  if (typeof requested === 'string' && requested.trim().length > 0) {
    const resolvedReq = path.resolve(requested.trim());
    if (isFilesystemRoot(resolvedReq)) {
      return {
        workspaceRoot: null,
        availableWorkspaces,
        rejectionReason: 'Filesystem root is not allowed as a VibeGuard workspace.',
      };
    }
    if (await isPluginDirectory(resolvedReq, pluginRoot)) {
      return {
        workspaceRoot: null,
        availableWorkspaces,
        rejectionReason: 'Plugin installation directory cannot be inspected as a workspace.',
      };
    }
    if (!(await isExistingDirectory(resolvedReq))) {
      return {
        workspaceRoot: null,
        availableWorkspaces,
        rejectionReason: 'Requested workspacePath does not exist or is not a directory.',
      };
    }
    if (await isSensitiveHomePath(resolvedReq, homeDir)) {
      return {
        workspaceRoot: null,
        availableWorkspaces,
        rejectionReason: 'Sensitive hidden directory cannot be selected as a VibeGuard workspace.',
      };
    }

    let isAuthorized = false;
    for (const root of trustedRoots) {
      if (await isPathWithinDirectory(resolvedReq, root)) {
        isAuthorized = true;
        break;
      }
    }

    if (isAuthorized) {
      selected = resolvedReq;
      addAvailable(resolvedReq);
      await recordActiveWorkspace(dataDir, resolvedReq, { pluginRoot });
    } else {
      let exactUserSelected = false;
      if (allowExactUserSelectedMatch === true) {
        for (const entry of userSelectedWorkspaces) {
          if (await isSameDirectory(resolvedReq, entry)) {
            exactUserSelected = true;
            break;
          }
        }
      }

      if (exactUserSelected) {
        selected = await resolveCanonicalPath(resolvedReq);
        addAvailable(selected);
      } else if (allowUserSelectedPath === true) {
        const validation = await validateUserSelectedHomeWorkspace(resolvedReq, homeDir);
        if (!validation.allowed || !validation.canonicalPath) {
          return {
            workspaceRoot: null,
            availableWorkspaces,
            rejectionReason:
              validation.reason ??
              'Requested workspacePath is outside authorized project directories.',
          };
        }
        selected = validation.canonicalPath;
        addAvailable(validation.canonicalPath);
        await recordUserSelectedWorkspace(dataDir, validation.canonicalPath, { pluginRoot });
      } else {
        return {
          workspaceRoot: null,
          availableWorkspaces,
          rejectionReason:
            trustedRoots.length === 0
              ? 'No authorized MCP roots or registered workspaces; cannot accept workspacePath.'
              : 'Requested workspacePath is outside authorized MCP roots and registered workspaces.',
        };
      }
    }
  }

  if (!selected && defaultWorkspace) {
    const resolvedDefault = path.resolve(defaultWorkspace);
    if (await isExistingDirectory(resolvedDefault)) {
      selected = resolvedDefault;
      addAvailable(resolvedDefault);
    }
  }

  if (!selected && mcpRoots.length > 0 && mcpRoots[0]) {
    selected = mcpRoots[0];
    await recordActiveWorkspace(dataDir, selected, { pluginRoot });
  }

  if (!selected && registryWorkspaces.length > 0 && registryWorkspaces[0]) {
    selected = registryWorkspaces[0];
  }

  if (
    !selected &&
    (allowUserSelectedPath === true || allowExactUserSelectedMatch === true) &&
    userSelectedWorkspaces.length > 0 &&
    userSelectedWorkspaces[0]
  ) {
    selected = userSelectedWorkspaces[0];
  }

  if (!selected) {
    const cwd = path.resolve(process.cwd());
    if (
      !isFilesystemRoot(cwd) &&
      (await isExistingDirectory(cwd)) &&
      !(await isPluginDirectory(cwd, pluginRoot)) &&
      !(await isSameDirectory(cwd, homeDir)) &&
      !(await isSensitiveHomePath(cwd, homeDir))
    ) {
      selected = cwd;
      addAvailable(cwd);
    }
  }

  return { workspaceRoot: selected, availableWorkspaces };
}
