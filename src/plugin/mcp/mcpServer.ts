import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  type CockpitActionName,
  type CockpitSnapshot,
  getCockpitSnapshot,
  runCockpitAction,
} from '../../core/cockpit/cockpitService';

export const COCKPIT_RESOURCE_URI = 'ui://vibeguard/cockpit.html';
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';

const ACTION_ENUM = z.enum([
  'createSnapshot',
  'rollbackLatest',
  'initGit',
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

function formatSnapshotSummary(snap: CockpitSnapshot): string {
  const blast = snap.blastRadius
    ? `${snap.blastRadius.level} (${snap.blastRadius.changedFiles} files, +${snap.blastRadius.addedLines}/-${snap.blastRadius.deletedLines})`
    : 'Git inactive';
  const prd = snap.docHealth.prdProgress;
  const prdText = prd.total > 0 ? `${prd.done}/${prd.total} (${prd.percent}%)` : 'No PRD.md';
  return [
    `VibeGuard Cockpit — ${snap.projectName}`,
    `Phase: ${snap.phase} | Stacks: ${snap.stacks.join(', ')}`,
    `PRD: ${prdText}${prd.nextTask ? ` | Next: ${prd.nextTask}` : ''}`,
    `Blast Radius: ${blast} | Snapshots: ${snap.snapshots.length}`,
    `Pending Setup Actions: ${snap.setupActions.length}`,
  ].join('\n');
}

/**
 * Creates the VibeGuard MCP Server exposing:
 * - `ui://vibeguard/cockpit.html` (SEP-1865 MCP App UI resource)
 * - `vibeguard_cockpit` (entry tool with `aux_pane` and `global` Antigravity entrypoints)
 * - `vibeguard_app_refresh` & `vibeguard_app_action` (app-only tools hidden from the model)
 */
export function createVibeGuardMcpServer(options?: {
  defaultWorkspace?: string;
  readAppHtml?: () => Promise<string>;
}): McpServer {
  const resolveWorkspace = (requested?: string): string => {
    if (typeof requested === 'string' && requested.trim().length > 0) {
      return requested.trim();
    }
    return options?.defaultWorkspace ?? process.cwd();
  };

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
          .describe('Workspace root path (defaults to current working directory).'),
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
      const snapshot = await getCockpitSnapshot(resolveWorkspace(workspacePath));
      return {
        content: [{ type: 'text', text: formatSnapshotSummary(snapshot) }],
        structuredContent: snapshot as unknown as Record<string, unknown>,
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
      const snapshot = await getCockpitSnapshot(resolveWorkspace(workspacePath));
      return {
        content: [{ type: 'text', text: formatSnapshotSummary(snapshot) }],
        structuredContent: snapshot as unknown as Record<string, unknown>,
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
      const result = await runCockpitAction(
        resolveWorkspace(workspacePath),
        action as CockpitActionName,
      );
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
