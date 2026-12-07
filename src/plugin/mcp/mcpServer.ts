import { readFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  COCKPIT_ACTION_NAMES,
  getCockpitSnapshot,
  runCockpitAction,
} from '../../core/cockpit/cockpitService';
import {
  isExistingDirectory,
  isPluginDirectory,
  resolvePluginDataDir,
} from '../../core/plugin/workspaceStore';
import { detectExternalTools } from '../../core/setup/hooksGuard';
import { APP_VERSION } from '../../core/version';
import {
  buildUnresolvedSnapshot,
  type CockpitActionToolPayload,
  type CockpitToolPayload,
  formatSnapshotSummary,
  parseRootUriToPath,
  resolveWorkspaceContext,
} from './workspaceResolution';

export const COCKPIT_RESOURCE_URI = 'ui://vibeguard/cockpit.html';
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';

export type { CockpitActionToolPayload, CockpitToolPayload };

const ACTION_ENUM = z.enum(COCKPIT_ACTION_NAMES);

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
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[VibeGuard MCP] Failed to list MCP roots: ${msg}\n`);
      return [];
    }
  }

  async function buildCockpitPayload(
    requested?: string,
    resolveOptions?: { allowUserSelectedPath?: boolean },
  ): Promise<CockpitToolPayload> {
    const { workspaceRoot, availableWorkspaces, rejectionReason } = await resolveWorkspaceContext({
      requested,
      defaultWorkspace: options?.defaultWorkspace,
      dataDir,
      pluginRoot,
      homeDir: resolvedHomeDir,
      collectMcpRoots,
      allowUserSelectedPath: resolveOptions?.allowUserSelectedPath,
    });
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
        {
          requested: workspacePath,
          defaultWorkspace: options?.defaultWorkspace,
          dataDir,
          pluginRoot,
          homeDir: resolvedHomeDir,
          collectMcpRoots,
          allowExactUserSelectedMatch: true,
        },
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

      const res = await runCockpitAction(workspaceRoot, action);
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
