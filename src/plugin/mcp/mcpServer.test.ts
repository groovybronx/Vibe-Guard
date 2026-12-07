import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ListRootsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  mapSetupTargetToCockpitAction,
  SETUP_TARGET_TO_COCKPIT_ACTION,
} from '../../core/cockpit/cockpitContract';
import { COCKPIT_ACTION_NAMES } from '../../core/cockpit/cockpitService';
import { recordActiveWorkspace } from '../../core/plugin/workspaceStore';
import type { SetupGuardActionTarget } from '../../core/setup/setupGuard';
import {
  COCKPIT_RESOURCE_URI,
  createVibeGuardMcpServer,
  MCP_APP_MIME_TYPE,
  resolveAppHtmlPath,
} from './mcpServer';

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
        docHealth?: { prdProgress?: { done?: number }; structureWarningsCount?: number };
      };
      expect(sc.workspaceResolved).toBe(true);
      expect(sc.phase).toBe('needs-setup');
      expect(sc.docHealth?.prdProgress?.done).toBe(1);
      expect(sc.docHealth?.structureWarningsCount).toBeGreaterThan(0);
      const contentItems = Array.isArray(callRes.content)
        ? (callRes.content as Array<{ type?: string; text?: string }>)
        : [];
      const textBlock = contentItems.find((c) => c.type === 'text');
      expect(textBlock?.text ?? '').toContain('Doc warnings:');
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

  it('keeps single-source action parity between cockpitContract, setupGuard targets, and mcpServer schema', async () => {
    const server = createVibeGuardMcpServer({
      dataDir,
      defaultWorkspace: tempDir,
      pluginRoot: pluginDir,
      readAppHtml: async () => '<html></html>',
    });
    const client = new Client({ name: 'contract-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const tools = await client.listTools();
      const actionTool = tools.tools.find((t) => t.name === 'vibeguard_app_action');
      const schemaProps = actionTool?.inputSchema?.properties as
        { action?: { enum?: string[] } } | undefined;
      expect(schemaProps?.action?.enum).toEqual([...COCKPIT_ACTION_NAMES]);

      for (const mappedAction of Object.values(SETUP_TARGET_TO_COCKPIT_ACTION)) {
        expect(COCKPIT_ACTION_NAMES).toContain(mappedAction);
      }

      const cliOnlyTargets: SetupGuardActionTarget[] = [
        'installLefthookCli',
        'installGitleaksCli',
        'initGithubRepo',
        'installGhCli',
      ];
      for (const target of cliOnlyTargets) {
        expect(mapSetupTargetToCockpitAction(target)).toBeNull();
      }
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('allows human-triggered vibeguard_app_refresh on safe home subdirectories without escalating model-callable roots or descendant access', async () => {
    const fakeHome = path.join(tempDir, 'fake-home');
    const safeProject = path.join(fakeHome, 'projects', 'demo-app');
    const nestedSub = path.join(safeProject, 'nested-sub');
    const otherProject = path.join(fakeHome, 'projects', 'other-app');
    const sshDir = path.join(fakeHome, '.ssh');
    const sshKeysDir = path.join(sshDir, 'keys');
    const libraryDir = path.join(fakeHome, 'Library');
    const dockerDir = path.join(fakeHome, '.docker');
    const nestedSsh = path.join(fakeHome, 'projects', '.ssh');
    const outsideDir = mkdtempSync(path.join(os.tmpdir(), 'vg-mcp-etc-'));
    const symlinkEscape = path.join(fakeHome, 'escape-link');

    mkdirSync(nestedSub, { recursive: true });
    mkdirSync(otherProject, { recursive: true });
    mkdirSync(sshKeysDir, { recursive: true });
    mkdirSync(libraryDir, { recursive: true });
    mkdirSync(dockerDir, { recursive: true });
    mkdirSync(nestedSsh, { recursive: true });
    symlinkSync(outsideDir, symlinkEscape);

    const prevCwd = process.cwd();
    process.chdir(pluginDir);

    const server = createVibeGuardMcpServer({
      dataDir,
      pluginRoot: pluginDir,
      homeDir: fakeHome,
      readAppHtml: async () => '<html></html>',
    });
    const client = new Client({ name: 'coldstart-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      // Model-side vibeguard_cockpit remains strictly confined to trustedRoots
      const modelRejected = await client.callTool({
        name: 'vibeguard_cockpit',
        arguments: { workspacePath: otherProject },
      });
      expect(
        (modelRejected.structuredContent as { workspaceResolved?: boolean }).workspaceResolved,
      ).toBe(false);

      // Human-triggered vibeguard_app_refresh rejects home root, ~/.ssh, ~/Library, ~/.docker, outside dirs, and symlink escapes
      for (const blockedPath of [
        fakeHome,
        sshDir,
        sshKeysDir,
        libraryDir,
        dockerDir,
        outsideDir,
        symlinkEscape,
      ]) {
        const res = await client.callTool({
          name: 'vibeguard_app_refresh',
          arguments: { workspacePath: blockedPath },
        });
        expect((res.structuredContent as { workspaceResolved?: boolean }).workspaceResolved).toBe(
          false,
        );
      }

      // Human-triggered vibeguard_app_refresh accepts safe home subdirectory
      const okRefresh = await client.callTool({
        name: 'vibeguard_app_refresh',
        arguments: { workspacePath: safeProject },
      });
      const okSc = okRefresh.structuredContent as {
        workspaceResolved?: boolean;
        workspaceRoot?: string;
      };
      expect(okSc.workspaceResolved).toBe(true);
      expect(okSc.workspaceRoot).toBe(realpathSync(safeProject));

      // Model-side vibeguard_cockpit STILL cannot access safeProject after vibeguard_app_refresh
      const modelStillRejected = await client.callTool({
        name: 'vibeguard_cockpit',
        arguments: { workspacePath: safeProject },
      });
      expect(
        (modelStillRejected.structuredContent as { workspaceResolved?: boolean }).workspaceResolved,
      ).toBe(false);

      // Exact match in vibeguard_app_action works, but descendant directory is rejected
      const actionRes = await client.callTool({
        name: 'vibeguard_app_action',
        arguments: { workspacePath: safeProject, action: 'protectEnv' },
      });
      expect((actionRes.structuredContent as { ok?: boolean }).ok).toBe(true);

      const descendantActionRes = await client.callTool({
        name: 'vibeguard_app_action',
        arguments: { workspacePath: nestedSub, action: 'protectEnv' },
      });
      expect((descendantActionRes.structuredContent as { ok?: boolean }).ok).toBe(false);

      // Even if a parent is a trusted defaultWorkspace, sensitive segments inside it are blocked
      const trustedParentServer = createVibeGuardMcpServer({
        dataDir,
        defaultWorkspace: path.join(fakeHome, 'projects'),
        pluginRoot: pluginDir,
        homeDir: fakeHome,
        readAppHtml: async () => '<html></html>',
      });
      const trustedClient = new Client({ name: 'trusted-client', version: '1.0.0' });
      const [tcTransport, tsTransport] = InMemoryTransport.createLinkedPair();
      await Promise.all([
        trustedParentServer.connect(tsTransport),
        trustedClient.connect(tcTransport),
      ]);
      try {
        const sensitiveChild = await trustedClient.callTool({
          name: 'vibeguard_cockpit',
          arguments: { workspacePath: nestedSsh },
        });
        expect(
          (sensitiveChild.structuredContent as { workspaceResolved?: boolean }).workspaceResolved,
        ).toBe(false);
      } finally {
        await Promise.all([trustedClient.close(), trustedParentServer.close()]);
      }
    } finally {
      process.chdir(prevCwd);
      rmSync(outsideDir, { recursive: true, force: true });
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('includes Code hygiene oversized file count in vibeguard_cockpit text summary', async () => {
    const projectDir = path.join(tempDir, 'hygiene-project');
    mkdirSync(path.join(projectDir, 'src'), { recursive: true });
    const bigBody = Array.from({ length: 505 }, (_, i) => `export const k${i} = ${i};`).join('\n');
    writeFileSync(path.join(projectDir, 'src', 'huge.ts'), `${bigBody}\n`, 'utf8');

    const server = createVibeGuardMcpServer({
      dataDir,
      defaultWorkspace: projectDir,
      pluginRoot: pluginDir,
      readAppHtml: async () => '<html></html>',
    });
    const client = new Client({ name: 'hygiene-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const callRes = await client.callTool({ name: 'vibeguard_cockpit', arguments: {} });
      const contentItems = Array.isArray(callRes.content)
        ? (callRes.content as Array<{ type?: string; text?: string }>)
        : [];
      const textBlock = contentItems.find((c) => c.type === 'text');
      expect(textBlock?.text ?? '').toContain('Code hygiene: 1 oversized file(s) (>500 LOC)');
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('never falls back to homeDir when process.cwd() equals homeDir', async () => {
    const fakeHome = mkdtempSync(path.join(os.tmpdir(), 'vg-mcp-home-cwd-'));
    const prevCwd = process.cwd();
    process.chdir(fakeHome);

    const server = createVibeGuardMcpServer({
      dataDir,
      pluginRoot: pluginDir,
      homeDir: fakeHome,
      readAppHtml: async () => '<html></html>',
    });
    const client = new Client({ name: 'home-cwd-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const callRes = await client.callTool({ name: 'vibeguard_cockpit', arguments: {} });
      const sc = callRes.structuredContent as { workspaceResolved?: boolean };
      expect(sc.workspaceResolved).toBe(false);
    } finally {
      process.chdir(prevCwd);
      rmSync(fakeHome, { recursive: true, force: true });
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('supports VIBEGUARD_APP_HTML override and produces a CSP-safe cockpit-app.html bundle', () => {
    const prevOverride = process.env.VIBEGUARD_APP_HTML;
    try {
      process.env.VIBEGUARD_APP_HTML = '/tmp/custom-cockpit.html';
      expect(resolveAppHtmlPath()).toBe('/tmp/custom-cockpit.html');
    } finally {
      if (prevOverride === undefined) {
        delete process.env.VIBEGUARD_APP_HTML;
      } else {
        process.env.VIBEGUARD_APP_HTML = prevOverride;
      }
    }

    const builtHtmlPath = path.resolve(process.cwd(), 'plugin/dist/cockpit-app.html');
    if (existsSync(builtHtmlPath)) {
      const html = readFileSync(builtHtmlPath, 'utf8');
      expect(html).toContain('<html lang="en">');
      expect(html).not.toMatch(/<script\s+src=/i);
      expect(html).not.toMatch(/<link\s+[^>]*href=/i);
      expect(html).not.toMatch(/@import\s+/i);
      expect(html).not.toMatch(/\sonclick=/i);
    }
  });
});
