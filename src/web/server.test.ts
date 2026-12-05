import { request as httpRequest } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebPreviewServer, resolveConfinedWorkspacePath } from './server';

interface RunningServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startTestServer(baseWorkspaceRoot: string): Promise<RunningServer> {
  const server = createWebPreviewServer({ baseWorkspaceRoot });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) {
            reject(err);
            return;
          }
          resolve();
        });
      }),
  };
}

describe('web preview server', () => {
  const tempDirs: string[] = [];

  async function makeTempDir(prefix: string): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  it('confines workspacePath strictly within baseWorkspaceRoot including symlinks', async () => {
    const baseDir = await makeTempDir('vg-web-base-');
    const outsideDir = await makeTempDir('vg-web-outside-');
    const subDir = path.join(baseDir, 'subpkg');
    const escapeLink = path.join(baseDir, 'escape-link');
    await mkdir(subDir, { recursive: true });
    await symlink(outsideDir, escapeLink);

    const rootRes = await resolveConfinedWorkspacePath(null, baseDir);
    expect(rootRes.ok).toBe(true);

    const subRes = await resolveConfinedWorkspacePath('subpkg', baseDir);
    expect(subRes.ok).toBe(true);

    const traversalRes = await resolveConfinedWorkspacePath('../', baseDir);
    expect(traversalRes.ok).toBe(false);
    if (!traversalRes.ok) {
      expect(traversalRes.statusCode).toBe(403);
    }

    const absoluteOutsideRes = await resolveConfinedWorkspacePath(outsideDir, baseDir);
    expect(absoluteOutsideRes.ok).toBe(false);
    if (!absoluteOutsideRes.ok) {
      expect(absoluteOutsideRes.statusCode).toBe(403);
    }

    const symlinkRes = await resolveConfinedWorkspacePath('escape-link', baseDir);
    expect(symlinkRes.ok).toBe(false);
    if (!symlinkRes.ok) {
      expect(symlinkRes.statusCode).toBe(403);
    }
  });

  it('serves HTML cockpit, health endpoint, and workspace snapshot', async () => {
    const workspace = await makeTempDir('vg-web-snap-');
    await writeFile(path.join(workspace, 'PRD.md'), '# PRD\n\n## M1\n- [x] Done\n- [ ] Next\n');

    const srv = await startTestServer(workspace);
    try {
      const htmlRes = await fetch(`${srv.baseUrl}/`);
      expect(htmlRes.status).toBe(200);
      expect(await htmlRes.text()).toContain('VibeGuard Cockpit');

      const healthRes = await fetch(`${srv.baseUrl}/api/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as { ok: boolean; service: string };
      expect(healthJson).toEqual({ ok: true, service: 'vibeguard-web-preview' });

      const snapRes = await fetch(`${srv.baseUrl}/api/snapshot`);
      expect(snapRes.status).toBe(200);
      const snap = (await snapRes.json()) as {
        docHealth: { prdProgress: { total: number; done: number } };
      };
      expect(snap.docHealth.prdProgress.total).toBe(2);
      expect(snap.docHealth.prdProgress.done).toBe(1);
    } finally {
      await srv.close();
    }
  });

  it('blocks out-of-workspace requests on snapshot, doc, radar, and action routes', async () => {
    const workspace = await makeTempDir('vg-web-sec-');
    const outside = await makeTempDir('vg-web-sec-out-');
    await writeFile(path.join(outside, 'PRD.md'), '# Secret outside PRD\n');

    const srv = await startTestServer(workspace);
    try {
      const snapRes = await fetch(
        `${srv.baseUrl}/api/snapshot?workspacePath=${encodeURIComponent(outside)}`,
      );
      expect(snapRes.status).toBe(403);

      const docOutsideRes = await fetch(
        `${srv.baseUrl}/api/doc?name=PRD.md&workspacePath=${encodeURIComponent(outside)}`,
      );
      expect(docOutsideRes.status).toBe(403);

      const docBadNameRes = await fetch(`${srv.baseUrl}/api/doc?name=../../etc/passwd`);
      expect(docBadNameRes.status).toBe(400);

      const radarRes = await fetch(
        `${srv.baseUrl}/api/radar?workspacePath=${encodeURIComponent(outside)}`,
      );
      expect(radarRes.status).toBe(403);

      const actionRes = await fetch(`${srv.baseUrl}/api/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'protectEnv', workspacePath: outside }),
      });
      expect(actionRes.status).toBe(403);
    } finally {
      await srv.close();
    }
  });

  it('reads allowed docs, scans fixtures with Radar, and executes valid actions inside workspace', async () => {
    const workspace = await makeTempDir('vg-web-ops-');
    await writeFile(path.join(workspace, 'PRD.md'), '# My Product\n\n## Goals\n- [ ] Build\n');
    await mkdir(path.join(workspace, 'fixtures'), { recursive: true });
    await writeFile(
      path.join(workspace, 'fixtures', 'leak.ts'),
      'export const key = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;\n',
    );

    const srv = await startTestServer(workspace);
    try {
      const docRes = await fetch(`${srv.baseUrl}/api/doc?name=PRD.md`);
      expect(docRes.status).toBe(200);
      const docBody = (await docRes.json()) as { name: string; content: string };
      expect(docBody.name).toBe('PRD.md');
      expect(docBody.content).toContain('# My Product');

      const radarRes = await fetch(`${srv.baseUrl}/api/radar?scope=fixtures`);
      expect(radarRes.status).toBe(200);
      const radarBody = (await radarRes.json()) as {
        filesScanned: number;
        findings: Array<{ ruleId: string }>;
      };
      expect(radarBody.filesScanned).toBe(1);
      expect(radarBody.findings.some((f) => f.ruleId === 'secrets/public-env-exposure')).toBe(true);

      const invalidActionRes = await fetch(`${srv.baseUrl}/api/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'notARealAction' }),
      });
      expect(invalidActionRes.status).toBe(400);

      const actionRes = await fetch(`${srv.baseUrl}/api/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'protectEnv' }),
      });
      expect(actionRes.status).toBe(200);
      const actionBody = (await actionRes.json()) as { ok: boolean };
      expect(actionBody.ok).toBe(true);

      const gitignore = await readFile(path.join(workspace, '.gitignore'), 'utf8');
      expect(gitignore).toContain('.env');
    } finally {
      await srv.close();
    }
  });

  it('rejects cross-origin, wrong-Host, and non-JSON POST requests with 403', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'vg-web-sec-'));
    const srv = await startTestServer(tmpDir);
    try {
      const wrongHostStatus = await new Promise<number>((resolve, reject) => {
        const target = new URL(`${srv.baseUrl}/api/health`);
        const req = httpRequest(
          {
            hostname: target.hostname,
            port: Number(target.port),
            path: target.pathname,
            method: 'GET',
            headers: { Host: 'evil.example.com:3000' },
          },
          (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          },
        );
        req.on('error', reject);
        req.end();
      });
      expect(wrongHostStatus).toBe(403);

      const crossOriginRes = await fetch(`${srv.baseUrl}/api/action`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example.com',
        },
        body: JSON.stringify({ action: 'protectEnv' }),
      });
      expect(crossOriginRes.status).toBe(403);

      const plainTextRes = await fetch(`${srv.baseUrl}/api/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ action: 'protectEnv' }),
      });
      expect(plainTextRes.status).toBe(403);
    } finally {
      await srv.close();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
