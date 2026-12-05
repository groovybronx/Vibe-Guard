import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ListRootsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordActiveWorkspace } from '../../core/plugin/workspaceStore';
import { COCKPIT_RESOURCE_URI, createVibeGuardMcpServer, MCP_APP_MIME_TYPE } from './mcpServer';

describe('mcpServer', () => {
  let tempDir: string;
  let dataDir: string;
  let pluginDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'vg-mcp-srv-'));
    dataDir = path.join(tempDir, 'plugin-data');
    pluginDir = path.join(tempDir, 'plugin-root');
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(
      path.join(tempDir, 'PRD.md'),
      '# Demo App\n\n## MVP\n- [x] Init\n- [ ] Build UI\n\nDetailed scope for the app.\n',
      'utf8',
    );
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('exposes UI resource, cockpit entrypoints, app-only tools, and returns structuredContent', async () => {
    const server = createVibeGuardMcpServer({
      defaultWorkspace: tempDir,
      dataDir,
      pluginRoot: pluginDir,
      readAppHtml: async () => '<!DOCTYPE html><html><body>VibeGuard</body></html>',
    });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const resources = await client.listResources();
      expect(resources.resources).toHaveLength(1);
      expect(resources.resources[0]?.uri).toBe(COCKPIT_RESOURCE_URI);
      expect(resources.resources[0]?.mimeType).toBe(MCP_APP_MIME_TYPE);

      const readRes = await client.readResource({ uri: COCKPIT_RESOURCE_URI });
      const firstContent = readRes.contents[0];
      expect(firstContent?.mimeType).toBe(MCP_APP_MIME_TYPE);
      expect(firstContent && 'text' in firstContent ? firstContent.text : '').toContain(
        'VibeGuard',
      );

      const tools = await client.listTools();
      const toolNames = tools.tools.map((t) => t.name);
      expect(toolNames).toContain('vibeguard_cockpit');
      expect(toolNames).toContain('vibeguard_app_refresh');
      expect(toolNames).toContain('vibeguard_app_action');

      const cockpitTool = tools.tools.find((t) => t.name === 'vibeguard_cockpit');
      expect(cockpitTool?._meta).toMatchObject({
        ui: { resourceUri: COCKPIT_RESOURCE_URI },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'VibeGuard' },
            { type: 'global', title: 'VibeGuard' },
          ],
        },
      });

      const appRefreshTool = tools.tools.find((t) => t.name === 'vibeguard_app_refresh');
      expect(appRefreshTool?._meta).toMatchObject({
        ui: { visibility: ['app'] },
      });

      const callRes = await client.callTool({ name: 'vibeguard_cockpit', arguments: {} });
      expect(callRes.structuredContent).toBeDefined();
      const sc = callRes.structuredContent as {
        workspaceResolved?: boolean;
        phase?: string;
        docHealth?: { prdProgress?: { done?: number } };
      };
      expect(sc.workspaceResolved).toBe(true);
      expect(sc.phase).toBe('needs-setup');
      expect(sc.docHealth?.prdProgress?.done).toBe(1);
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('resolves workspace from MCP client roots/list and ignores pluginRoot', async () => {
    const projectDir = path.join(tempDir, 'my-project');
    mkdirSync(projectDir);
    writeFileSync(path.join(projectDir, 'package.json'), '{"name":"my-project"}\n', 'utf8');

    const server = createVibeGuardMcpServer({
      dataDir,
      pluginRoot: pluginDir,
      readAppHtml: async () => '<html></html>',
    });
    const client = new Client(
      { name: 'roots-client', version: '1.0.0' },
      { capabilities: { roots: {} } },
    );
    client.setRequestHandler(ListRootsRequestSchema, async () => ({
      roots: [
        { uri: pathToFileURL(pluginDir).href, name: 'plugin' },
        { uri: pathToFileURL(projectDir).href, name: 'my-project' },
      ],
    }));

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const callRes = await client.callTool({ name: 'vibeguard_cockpit', arguments: {} });
      const sc = callRes.structuredContent as {
        workspaceResolved?: boolean;
        workspaceRoot?: string;
        projectName?: string;
        stacks?: string[];
        availableWorkspaces?: string[];
      };
      expect(sc.workspaceResolved).toBe(true);
      expect(sc.workspaceRoot).toBe(path.resolve(projectDir));
      expect(sc.projectName).toBe('my-project');
      expect(sc.stacks).toContain('Node.js / TypeScript');
      expect(sc.availableWorkspaces).not.toContain(path.resolve(pluginDir));
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('falls back to hook-recorded workspace registry when client has no roots', async () => {
    const hookProj = path.join(tempDir, 'hook-project');
    mkdirSync(hookProj);
    await recordActiveWorkspace(dataDir, hookProj, { pluginRoot: pluginDir });

    const server = createVibeGuardMcpServer({
      dataDir,
      pluginRoot: pluginDir,
      readAppHtml: async () => '<html></html>',
    });
    const client = new Client({ name: 'no-roots-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const callRes = await client.callTool({ name: 'vibeguard_cockpit', arguments: {} });
      const sc = callRes.structuredContent as {
        workspaceResolved?: boolean;
        workspaceRoot?: string;
        projectName?: string;
      };
      expect(sc.workspaceResolved).toBe(true);
      expect(sc.workspaceRoot).toBe(path.resolve(hookProj));
      expect(sc.projectName).toBe('hook-project');
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('returns workspaceResolved: false instead of inspecting pluginRoot when cwd is pluginRoot', async () => {
    const prevCwd = process.cwd();
    process.chdir(pluginDir);

    const server = createVibeGuardMcpServer({
      dataDir,
      pluginRoot: pluginDir,
      readAppHtml: async () => '<html></html>',
    });
    const client = new Client({ name: 'empty-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const callRes = await client.callTool({ name: 'vibeguard_cockpit', arguments: {} });
      const sc = callRes.structuredContent as {
        workspaceResolved?: boolean;
        workspaceRoot?: string;
      };
      expect(sc.workspaceResolved).toBe(false);
      expect(sc.workspaceRoot).toBe('');
    } finally {
      process.chdir(prevCwd);
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('rejects workspacePath outside authorized MCP roots and blocks actions on unauthorized paths', async () => {
    const allowedDir = path.join(tempDir, 'allowed-project');
    const outsideDir = mkdtempSync(path.join(os.tmpdir(), 'vg-mcp-outside-'));
    mkdirSync(allowedDir, { recursive: true });

    const server = createVibeGuardMcpServer({
      defaultWorkspace: allowedDir,
      dataDir,
      pluginRoot: pluginDir,
      readAppHtml: async () => '<html></html>',
    });
    const client = new Client({ name: 'security-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const cockpitRes = await client.callTool({
        name: 'vibeguard_cockpit',
        arguments: { workspacePath: outsideDir },
      });
      const sc = cockpitRes.structuredContent as {
        workspaceResolved?: boolean;
        errorMessage?: string;
      };
      expect(sc.workspaceResolved).toBe(false);
      expect(sc.errorMessage).toContain('outside authorized');

      const actionRes = await client.callTool({
        name: 'vibeguard_app_action',
        arguments: { workspacePath: outsideDir, action: 'initGit' },
      });
      const actionSc = actionRes.structuredContent as {
        ok?: boolean;
        workspaceResolved?: boolean;
        message?: string;
      };
      expect(actionSc.ok).toBe(false);
      expect(actionSc.workspaceResolved).toBe(false);
      expect(actionSc.message).toContain('outside authorized');

      const pluginRes = await client.callTool({
        name: 'vibeguard_cockpit',
        arguments: { workspacePath: pluginDir },
      });
      const pluginSc = pluginRes.structuredContent as {
        workspaceResolved?: boolean;
        errorMessage?: string;
      };
      expect(pluginSc.workspaceResolved).toBe(false);
      expect(pluginSc.errorMessage).toContain('Plugin installation directory');
    } finally {
      rmSync(outsideDir, { recursive: true, force: true });
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('executes setupDebug, syncAgents, and scanRadar via vibeguard_app_action', async () => {
    const projectDir = path.join(tempDir, 'parity-project');
    mkdirSync(projectDir);
    writeFileSync(path.join(projectDir, 'package.json'), '{"name":"mcp-parity"}\n', 'utf8');
    writeFileSync(
      path.join(projectDir, 'leak.ts'),
      'export const k = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;\n',
      'utf8',
    );

    const server = createVibeGuardMcpServer({
      dataDir,
      defaultWorkspace: projectDir,
      pluginRoot: pluginDir,
      readAppHtml: async () => '<html></html>',
    });
    const client = new Client({ name: 'parity-client', version: '1.0.0' }, { capabilities: {} });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const debugRes = await client.callTool({
        name: 'vibeguard_app_action',
        arguments: { action: 'setupDebug' },
      });
      expect((debugRes.structuredContent as { ok?: boolean }).ok).toBe(true);

      const syncRes = await client.callTool({
        name: 'vibeguard_app_action',
        arguments: { action: 'syncAgents' },
      });
      expect((syncRes.structuredContent as { ok?: boolean }).ok).toBe(true);

      const radarRes = await client.callTool({
        name: 'vibeguard_app_action',
        arguments: { action: 'scanRadar' },
      });
      const radarSc = radarRes.structuredContent as { ok?: boolean; warnings?: string[] };
      expect(radarSc.ok).toBe(true);
      expect(radarSc.warnings?.length).toBeGreaterThan(0);
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});
