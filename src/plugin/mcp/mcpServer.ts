import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  type CockpitActionName,
  type CockpitActionResult,
  type CockpitSnapshot,
  getCockpitSnapshot,
  runCockpitAction,
} from '../../core/cockpit/cockpitService';
import {
  isExistingDirectory,
  isPluginDirectory,
  loadWorkspaceRegistry,
  recordActiveWorkspace,
  resolvePluginDataDir,
} from '../../core/plugin/workspaceStore';
import { STACK_PROFILES } from '../../core/stacks/stackRegistry';

export const COCKPIT_RESOURCE_URI = 'ui://vibeguard/cockpit.html';
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';

export interface CockpitToolPayload extends CockpitSnapshot {
  workspaceResolved: boolean;
  availableWorkspaces: string[];
}

export interface CockpitActionToolPayload extends Omit<CockpitActionResult, 'snapshot'> {
  workspaceResolved: boolean;
  availableWorkspaces: string[];
  snapshot: CockpitToolPayload;
}

const ACTION_ENUM = z.enum([
  'createSnapshot',
  'rollbackLatest',
  'initGit',
  'protectEnv',
  'applyQuality',
  'setupLefthook',
  'setupCi',
  'setupRelease',
]);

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

function buildUnresolvedSnapshot(availableWorkspaces: string[]): CockpitToolPayload {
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
    },
    isGitRepo: false,
    hasRemoteOrigin: false,
    hasDependabot: false,
    blastRadius: null,
    snapshots: [],
    externalTools: {
      lefthook: false,
      gitleaks: false,
      gh: false,
      installCommands: {
        lefthook: 'brew install lefthook',
        gitleaks: 'brew install gitleaks',
        gh: 'brew install gh',
      },
    },
    setupActions: [],
    setupCards: [],
    workspaceResolved: false,
    availableWorkspaces,
  };
}

function formatSnapshotSummary(snap: CockpitToolPayload): string {
  if (!snap.workspaceResolved) {
    const known =
      snap.availableWorkspaces.length > 0
        ? `Known workspaces: ${snap.availableWorkspaces.join(', ')}`
        : 'Pass `workspacePath` or select a workspace folder in the Cockpit UI.';
    return `VibeGuard Cockpit — No active workspace detected.\n${known}`;
  }
  const blast = snap.blastRadius
    ? `${snap.blastRadius.level} (${snap.blastRadius.changedFiles} files, +${snap.blastRadius.addedLines}/-${snap.blastRadius.deletedLines})`
    : 'Git inactive';
  const prd = snap.docHealth.prdProgress;
  const prdText = prd.total > 0 ? `${prd.done}/${prd.total} (${prd.percent}%)` : 'No PRD.md';
  return [
    `VibeGuard Cockpit — ${snap.projectName} (${snap.workspaceRoot})`,
    `Phase: ${snap.phase} | Stacks: ${snap.stacks.join(', ')}`,
    `PRD: ${prdText}${prd.nextTask ? ` | Next: ${prd.nextTask}` : ''}`,
    `Blast Radius: ${blast} | Snapshots: ${snap.snapshots.length}`,
    `Pending Setup Actions: ${snap.setupActions.length}`,
  ].join('\n');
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
  readAppHtml?: () => Promise<string>;
}): McpServer {
  const dataDir = options?.dataDir ?? resolvePluginDataDir(process.argv, process.env);
  const pluginRoot =
    options?.pluginRoot ?? (process.env.PLUGIN_ROOT?.trim() || path.resolve(__dirname, '..'));

  const readHtml =
    options?.readAppHtml ??
    (async () => {
      const htmlPath = resolveAppHtmlPath();
      return readFile(htmlPath, 'utf8');
    });

  const server = new McpServer({
    name: 'vibeguard',
    version: '0.10.0',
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

  async function resolveWorkspaceContext(requested?: string): Promise<{
    workspaceRoot: string | null;
    availableWorkspaces: string[];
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

    let selected: string | null = null;

    if (typeof requested === 'string' && requested.trim().length > 0) {
      const resolvedReq = path.resolve(requested.trim());
      if (await isExistingDirectory(resolvedReq)) {
        selected = resolvedReq;
        addAvailable(resolvedReq);
        await recordActiveWorkspace(dataDir, resolvedReq, { pluginRoot });
      }
    }

    for (const r of mcpRoots) {
      addAvailable(r);
    }
    for (const r of registryWorkspaces) {
      addAvailable(r);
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

    if (!selected) {
      const cwd = path.resolve(process.cwd());
      if ((await isExistingDirectory(cwd)) && !(await isPluginDirectory(cwd, pluginRoot))) {
        selected = cwd;
        addAvailable(cwd);
      }
    }

    return { workspaceRoot: selected, availableWorkspaces };
  }

  async function buildCockpitPayload(requested?: string): Promise<CockpitToolPayload> {
    const { workspaceRoot, availableWorkspaces } = await resolveWorkspaceContext(requested);
    if (!workspaceRoot) {
      return buildUnresolvedSnapshot(availableWorkspaces);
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
        structuredContent: payload as unknown as Record<string, unknown>,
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
      const payload = await buildCockpitPayload(workspacePath);
      return {
        content: [{ type: 'text', text: formatSnapshotSummary(payload) }],
        structuredContent: payload as unknown as Record<string, unknown>,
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
      const { workspaceRoot, availableWorkspaces } = await resolveWorkspaceContext(workspacePath);
      if (!workspaceRoot) {
        const unresolved = buildUnresolvedSnapshot(availableWorkspaces);
        const result: CockpitActionToolPayload = {
          ok: false,
          message: 'No active workspace selected. Pick or enter a project path first.',
          workspaceResolved: false,
          availableWorkspaces,
          snapshot: unresolved,
        };
        return {
          content: [{ type: 'text', text: result.message }],
          structuredContent: result as unknown as Record<string, unknown>,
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
        structuredContent: result as unknown as Record<string, unknown>,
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
  startMcpServer().catch((error: unknown) => {
    process.stderr.write(`[VibeGuard MCP] Fatal startup error: ${String(error)}\n`);
    process.exit(1);
  });
}
