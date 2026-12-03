import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COCKPIT_RESOURCE_URI, createVibeGuardMcpServer, MCP_APP_MIME_TYPE } from './mcpServer';

describe('mcpServer', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'vg-mcp-srv-'));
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
        phase?: string;
        docHealth?: { prdProgress?: { done?: number } };
      };
      expect(sc.phase).toBe('needs-setup');
      expect(sc.docHealth?.prdProgress?.done).toBe(1);
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});
