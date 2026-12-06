import { readFile, realpath } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  COCKPIT_ACTION_NAMES,
  type CockpitActionName,
  type CockpitActionResult,
  type CockpitSnapshot,
  getCockpitSnapshot,
  runCockpitAction,
} from '../../core/cockpit/cockpitService';
import { isPathWithinDirectory, resolveCanonicalPath } from '../../core/fs/fsHelpers';
import { DEFAULT_OVERSIZED_FILE_LINES } from '../../core/hygiene/codeHygiene';
import {
  isExistingDirectory,
  isPluginDirectory,
  isSameDirectory,
  loadWorkspaceRegistry,
  recordActiveWorkspace,
  recordUserSelectedWorkspace,
  resolvePluginDataDir,
} from '../../core/plugin/workspaceStore';
import { detectExternalTools, type ExternalToolsStatus } from '../../core/setup/hooksGuard';
import { STACK_PROFILES } from '../../core/stacks/stackRegistry';
import { APP_VERSION } from '../../core/version';

export const COCKPIT_RESOURCE_URI = 'ui://vibeguard/cockpit.html';
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';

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

const ACTION_ENUM = z.enum(COCKPIT_ACTION_NAMES);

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

async function isSensitiveHomePath(candidatePath: string, homeDir: string): Promise<boolean> {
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

async function validateUserSelectedHomeWorkspace(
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
 * Resolves the MCP App HTML path, supporting `VIBEGUARD_APP_HTML` for rapid UI iteration.
 */
export function resolveAppHtmlPath(): string {
  const override = process.env.VIBEGUARD_APP_HTML?.trim();
  if (override) {
    return override;
  }
  return path.resolve(__dirname, 'cockpit-app.html');
}

function buildUnresolvedSnapshot(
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

function formatSnapshotSummary(snap: CockpitToolPayload): string {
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

function parseRootUriToPath(uri: string): string | null {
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

type StructuredContentValue = string | number | boolean | null | undefined | object;

function toStructuredContent(payload: object): Record<string, StructuredContentValue> {
  return payload as Record<string, StructuredContentValue>;
}

/**
 * Creates the VibeGuard MCP Server exposing:
 * - `ui://vibeguard/cockpit.html` (SEP-1865 MCP App UI resource)
 * - `vibeguard_cockpit` (entry tool with `aux_pane` and `global` Antigravity entrypoints)
 * - `vibeguard_app_refresh` & `vibeguard_app_action` (app-only tools hidden from the model)
 */
export function createVibeGuardMcpServer(options?: {
  defaultWorkspace?: string;
  dataDir?: string;
  pluginRoot?: string;
  homeDir?: string;
  readAppHtml?: () => Promise<string>;
}): McpServer {
  const dataDir = options?.dataDir ?? resolvePluginDataDir(process.argv, process.env);
  const pluginRoot =
    options?.pluginRoot ?? (process.env.PLUGIN_ROOT?.trim() || path.resolve(__dirname, '..'));
  const resolvedHomeDir = options?.homeDir ?? os.homedir();

  const readHtml =
    options?.readAppHtml ??
    (async (): Promise<string> => {
      const htmlPath = resolveAppHtmlPath();
      return readFile(htmlPath, 'utf8');
    });

  const server = new McpServer({
    name: 'vibeguard',
    version: APP_VERSION,
  });

  async function collectMcpRoots(): Promise<string[]> {
    try {
      if (!server.server.getClientCapabilities()?.roots) {
        return [];
      }
      const res = await server.server.listRoots();
      const validRoots: string[] = [];
      for (const root of res.roots) {
        const fsPath = parseRootUriToPath(root.uri);
        if (!fsPath) {
          continue;
        }
        const resolved = path.resolve(fsPath);
        if (
          (await isExistingDirectory(resolved)) &&
          !(await isPluginDirectory(resolved, pluginRoot)) &&
          !validRoots.includes(resolved)
        ) {
          validRoots.push(resolved);
        }
      }
      return validRoots;
    } catch {
      return [];
    }
  }

  async function resolveWorkspaceContext(
    requested?: string,
    resolveOptions?: {
      allowUserSelectedPath?: boolean;
      allowExactUserSelectedMatch?: boolean;
    },
  ): Promise<{
    workspaceRoot: string | null;
    availableWorkspaces: string[];
    rejectionReason?: string;
  }> {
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
    if (options?.defaultWorkspace) {
      const resolvedDefault = path.resolve(options.defaultWorkspace);
      if (await isExistingDirectory(resolvedDefault)) {
        addAvailable(resolvedDefault);
        addTrustedRoot(resolvedDefault);
      }
    }
    if (
      resolveOptions?.allowUserSelectedPath === true ||
      resolveOptions?.allowExactUserSelectedMatch === true
    ) {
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
      if (await isSensitiveHomePath(resolvedReq, resolvedHomeDir)) {
        return {
          workspaceRoot: null,
          availableWorkspaces,
          rejectionReason:
            'Sensitive hidden directory cannot be selected as a VibeGuard workspace.',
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
        if (resolveOptions?.allowExactUserSelectedMatch === true) {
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
        } else if (resolveOptions?.allowUserSelectedPath === true) {
          const validation = await validateUserSelectedHomeWorkspace(resolvedReq, resolvedHomeDir);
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

    if (!selected && options?.defaultWorkspace) {
      const resolvedDefault = path.resolve(options.defaultWorkspace);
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
      (resolveOptions?.allowUserSelectedPath === true ||
        resolveOptions?.allowExactUserSelectedMatch === true) &&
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
        !(await isPluginDirectory(cwd, pluginRoot))
      ) {
        selected = cwd;
        addAvailable(cwd);
      }
    }

    return { workspaceRoot: selected, availableWorkspaces };
  }

  async function buildCockpitPayload(
    requested?: string,
    resolveOptions?: { allowUserSelectedPath?: boolean },
  ): Promise<CockpitToolPayload> {
    const { workspaceRoot, availableWorkspaces, rejectionReason } = await resolveWorkspaceContext(
      requested,
      resolveOptions,
    );
    if (!workspaceRoot) {
      const externalTools = await detectExternalTools();
      return buildUnresolvedSnapshot(availableWorkspaces, externalTools, rejectionReason);
    }
    const snapshot = await getCockpitSnapshot(workspaceRoot);
    return {
      ...snapshot,
      workspaceResolved: true,
      availableWorkspaces,
    };
  }

  server.registerResource(
    'vibeguard-cockpit-app',
    COCKPIT_RESOURCE_URI,
    {
      title: 'VibeGuard Cockpit',
      description: 'Interactive VibeGuard project guardrail and workflow cockpit.',
      mimeType: MCP_APP_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => {
      const html = await readHtml();
      return {
        contents: [
          {
            uri: COCKPIT_RESOURCE_URI,
            mimeType: MCP_APP_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                prefersBorder: false,
              },
            },
          },
        ],
      };
    },
  );

  server.registerTool(
    'vibeguard_cockpit',
    {
      title: 'VibeGuard Cockpit',
      description:
        'Opens the VibeGuard Cockpit showing project phase, PRD.md progress, Git Blast Radius, snapshots, and 1-click pro setup actions.',
      inputSchema: {
        workspacePath: z
          .string()
          .optional()
          .describe('Workspace root path (defaults to active Antigravity workspace).'),
      },
      _meta: {
        ui: {
          resourceUri: COCKPIT_RESOURCE_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'VibeGuard' },
            { type: 'global', title: 'VibeGuard' },
          ],
        },
      },
    },
    async ({ workspacePath }) => {
      const payload = await buildCockpitPayload(workspacePath);
      return {
        content: [{ type: 'text', text: formatSnapshotSummary(payload) }],
        structuredContent: toStructuredContent(payload),
      };
    },
  );

  server.registerTool(
    'vibeguard_app_refresh',
    {
      title: 'Refresh VibeGuard Cockpit',
      description: 'Refreshes VibeGuard Cockpit state (app-only).',
      inputSchema: {
        workspacePath: z.string().optional(),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async ({ workspacePath }) => {
      const payload = await buildCockpitPayload(workspacePath, { allowUserSelectedPath: true });
      return {
        content: [{ type: 'text', text: formatSnapshotSummary(payload) }],
        structuredContent: toStructuredContent(payload),
      };
    },
  );

  server.registerTool(
    'vibeguard_app_action',
    {
      title: 'Run VibeGuard Action',
      description: 'Executes a deterministic VibeGuard Cockpit setup or Git action (app-only).',
      inputSchema: {
        workspacePath: z.string().optional(),
        action: ACTION_ENUM,
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async ({ workspacePath, action }) => {
      const { workspaceRoot, availableWorkspaces, rejectionReason } = await resolveWorkspaceContext(
        workspacePath,
        { allowExactUserSelectedMatch: true },
      );
      if (!workspaceRoot) {
        const externalTools = await detectExternalTools();
        const unresolved = buildUnresolvedSnapshot(
          availableWorkspaces,
          externalTools,
          rejectionReason,
        );
        const result: CockpitActionToolPayload = {
          ok: false,
          message:
            rejectionReason ?? 'No active workspace selected. Pick or enter a project path first.',
          workspaceResolved: false,
          availableWorkspaces,
          snapshot: unresolved,
        };
        return {
          content: [{ type: 'text', text: result.message }],
          structuredContent: toStructuredContent(result),
        };
      }

      const res = await runCockpitAction(workspaceRoot, action as CockpitActionName);
      const result: CockpitActionToolPayload = {
        ok: res.ok,
        message: res.message,
        warnings: res.warnings,
        workspaceResolved: true,
        availableWorkspaces,
        snapshot: {
          ...res.snapshot,
          workspaceResolved: true,
          availableWorkspaces,
        },
      };
      return {
        content: [{ type: 'text', text: result.message }],
        structuredContent: toStructuredContent(result),
      };
    },
  );

  return server;
}

/**
 * Starts the VibeGuard MCP Server over Stdio when executed as a standalone process.
 */
async function startMcpServer(): Promise<void> {
  const server = createVibeGuardMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (typeof require !== 'undefined' && require.main === module) {
  startMcpServer().catch((error) => {
    const msg = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[VibeGuard MCP] Fatal startup error: ${msg}\n`);
    process.exit(1);
  });
}
