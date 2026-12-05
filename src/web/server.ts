import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { z } from 'zod';
import {
  type CockpitActionName,
  getCockpitSnapshot,
  runCockpitAction,
} from '../core/cockpit/cockpitService';
import { analyzeDocument, collectWorkspaceRadarFiles } from '../core/radar/analyzer';
import type { FindingSeverity } from '../core/types';
import { renderWebCockpitHtml } from './cockpitPage';

const DEFAULT_PORT = 3000;
const DEFAULT_HOST = '127.0.0.1';
const MAX_BODY_BYTES = 64 * 1024;

const ALLOWED_DOCS: ReadonlySet<string> = new Set([
  'PRD.md',
  'ARCHITECTURE.md',
  'README.md',
  'AGENTS.md',
  'CHANGELOG.md',
]);

const ActionRequestSchema = z.object({
  action: z.enum([
    'createSnapshot',
    'rollbackLatest',
    'initGit',
    'protectEnv',
    'applyQuality',
    'setupLefthook',
    'setupCi',
    'setupRelease',
  ]),
  workspacePath: z.string().trim().min(1).optional(),
});

export interface WebPreviewServerOptions {
  baseWorkspaceRoot?: string;
}

interface RadarFindingView {
  filePath: string;
  ruleId: string;
  severity: FindingSeverity;
  line: number;
  riskSummary: string;
  impactSummary: string;
}

interface RadarScanResponse {
  scope: 'workspace' | 'fixtures';
  filesScanned: number;
  findings: RadarFindingView[];
}

type WorkspaceResolutionResult =
  { ok: true; workspaceRoot: string } | { ok: false; statusCode: 400 | 403; error: string };

function sendJson(res: ServerResponse, statusCode: number, payload: object): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendHtml(res: ServerResponse, statusCode: number, html: string): void {
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(html);
}

function isWithinDirectory(candidatePath: string, baseDir: string): boolean {
  if (candidatePath === baseDir) {
    return true;
  }
  const prefix = baseDir.endsWith(path.sep) ? baseDir : `${baseDir}${path.sep}`;
  return candidatePath.startsWith(prefix);
}

async function resolveCanonicalDirectory(dirPath: string): Promise<string | null> {
  try {
    const canonical = await realpath(dirPath);
    const info = await stat(canonical);
    return info.isDirectory() ? canonical : null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[VibeGuard Web] Directory check failed for "${dirPath}": ${message}\n`);
    return null;
  }
}

/**
 * Resolves a requested workspace directory while strictly confining access
 * inside `baseWorkspaceRoot` (including symlink resolution).
 */
export async function resolveConfinedWorkspacePath(
  requested: string | null,
  baseWorkspaceRoot: string = process.cwd(),
): Promise<WorkspaceResolutionResult> {
  const canonicalBase = await resolveCanonicalDirectory(path.resolve(baseWorkspaceRoot));
  if (!canonicalBase) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Base workspace directory does not exist or is not accessible.',
    };
  }

  const trimmed = requested?.trim() ?? '';
  if (trimmed.length === 0) {
    return { ok: true, workspaceRoot: canonicalBase };
  }

  const resolvedCandidate = path.resolve(canonicalBase, trimmed);
  if (!isWithinDirectory(resolvedCandidate, canonicalBase)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Workspace path must stay inside the active workspace directory.',
    };
  }

  const canonicalCandidate = await resolveCanonicalDirectory(resolvedCandidate);
  if (!canonicalCandidate) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Workspace directory does not exist or is not accessible.',
    };
  }

  if (!isWithinDirectory(canonicalCandidate, canonicalBase)) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Workspace path must stay inside the active workspace directory.',
    };
  }

  return { ok: true, workspaceRoot: canonicalCandidate };
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    req.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        reject(new Error('Request body exceeds maximum allowed size.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', (err: Error) => {
      reject(err);
    });
  });
}

async function runRadarScan(
  workspaceRoot: string,
  scope: 'workspace' | 'fixtures',
): Promise<RadarScanResponse> {
  const findings: RadarFindingView[] = [];
  let targetFiles: string[] = [];

  if (scope === 'fixtures') {
    const fixturesDir = path.join(workspaceRoot, 'fixtures');
    try {
      const entries = await readdir(fixturesDir, { withFileTypes: true });
      targetFiles = entries
        .filter((entry) => entry.isFile())
        .map((entry) => path.posix.join('fixtures', entry.name));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[VibeGuard Web] Could not read fixtures directory: ${message}\n`);
      return { scope, filesScanned: 0, findings: [] };
    }
  } else {
    targetFiles = await collectWorkspaceRadarFiles(workspaceRoot);
  }

  for (const relPath of targetFiles) {
    const fullPath = path.join(workspaceRoot, relPath);
    try {
      const content = await readFile(fullPath, 'utf8');
      const fileFindings = await analyzeDocument(relPath, content);
      for (const finding of fileFindings) {
        findings.push({
          filePath: relPath,
          ruleId: finding.ruleId,
          severity: finding.severity,
          line: finding.range.start.line,
          riskSummary: finding.riskSummary,
          impactSummary: finding.impactSummary,
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[VibeGuard Web] Skipped Radar file "${relPath}": ${message}\n`);
    }
  }

  return {
    scope,
    filesScanned: targetFiles.length,
    findings,
  };
}

function isLoopbackHost(hostValue: string): boolean {
  const trimmed = hostValue.trim().toLowerCase();
  if (!trimmed) {
    return false;
  }
  const hostname = trimmed.startsWith('[')
    ? trimmed.slice(0, trimmed.indexOf(']') + 1)
    : (trimmed.split(':')[0] ?? '');
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

function isAllowedOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) {
    return true;
  }
  try {
    const parsed = new URL(originHeader);
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  baseWorkspaceRoot: string,
): Promise<void> {
  if (req.headers.host && !isLoopbackHost(req.headers.host)) {
    sendJson(res, 403, { error: 'Forbidden Host header.' });
    return;
  }

  const method = req.method ?? 'GET';
  const rawUrl = req.url ?? '/';
  const parsedUrl = new URL(rawUrl, 'http://localhost');
  const pathname = parsedUrl.pathname;

  if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    sendHtml(res, 200, renderWebCockpitHtml());
    return;
  }

  if (method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, { ok: true, service: 'vibeguard-web-preview' });
    return;
  }

  if (method === 'GET' && pathname === '/api/snapshot') {
    const resolved = await resolveConfinedWorkspacePath(
      parsedUrl.searchParams.get('workspacePath'),
      baseWorkspaceRoot,
    );
    if (!resolved.ok) {
      sendJson(res, resolved.statusCode, { error: resolved.error });
      return;
    }
    const snapshot = await getCockpitSnapshot(resolved.workspaceRoot);
    sendJson(res, 200, snapshot);
    return;
  }

  if (method === 'GET' && pathname === '/api/radar') {
    const resolved = await resolveConfinedWorkspacePath(
      parsedUrl.searchParams.get('workspacePath'),
      baseWorkspaceRoot,
    );
    if (!resolved.ok) {
      sendJson(res, resolved.statusCode, { error: resolved.error });
      return;
    }
    const rawScope = parsedUrl.searchParams.get('scope');
    const scope: 'workspace' | 'fixtures' = rawScope === 'fixtures' ? 'fixtures' : 'workspace';
    const report = await runRadarScan(resolved.workspaceRoot, scope);
    sendJson(res, 200, report);
    return;
  }

  if (method === 'GET' && pathname === '/api/doc') {
    const docName = parsedUrl.searchParams.get('name');
    if (!docName || !ALLOWED_DOCS.has(docName)) {
      sendJson(res, 400, { error: 'Unsupported document name.' });
      return;
    }
    const resolved = await resolveConfinedWorkspacePath(
      parsedUrl.searchParams.get('workspacePath'),
      baseWorkspaceRoot,
    );
    if (!resolved.ok) {
      sendJson(res, resolved.statusCode, { error: resolved.error });
      return;
    }
    try {
      const targetDocPath = path.join(resolved.workspaceRoot, docName);
      const canonicalDocPath = await realpath(targetDocPath);
      if (!isWithinDirectory(canonicalDocPath, resolved.workspaceRoot)) {
        sendJson(res, 403, { error: 'Document path must stay inside the active workspace.' });
        return;
      }
      const content = await readFile(canonicalDocPath, 'utf8');
      sendJson(res, 200, { name: docName, content });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[VibeGuard Web] Failed reading "${docName}": ${message}\n`);
      sendJson(res, 404, { error: `${docName} was not found in the active workspace.` });
    }
    return;
  }

  if (method === 'POST' && pathname === '/api/action') {
    const contentType = req.headers['content-type'] ?? '';
    if (!contentType.toLowerCase().startsWith('application/json')) {
      sendJson(res, 403, { error: 'Content-Type must be application/json.' });
      return;
    }
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (!isAllowedOrigin(originHeader)) {
      sendJson(res, 403, { error: 'Cross-origin POST requests are forbidden.' });
      return;
    }

    let rawBody = '';
    try {
      rawBody = await readRequestBody(req);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[VibeGuard Web] Request body error: ${message}\n`);
      sendJson(res, 400, { error: message });
      return;
    }

    let parsedJson: object | null = null;
    try {
      const decoded: object | null = JSON.parse(rawBody);
      parsedJson = decoded;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[VibeGuard Web] Invalid JSON payload: ${message}\n`);
      sendJson(res, 400, { error: 'Invalid JSON request body.' });
      return;
    }

    const parsed = ActionRequestSchema.safeParse(parsedJson);
    if (!parsed.success) {
      sendJson(res, 400, { error: 'Invalid cockpit action payload.' });
      return;
    }

    const resolved = await resolveConfinedWorkspacePath(
      parsed.data.workspacePath ?? null,
      baseWorkspaceRoot,
    );
    if (!resolved.ok) {
      sendJson(res, resolved.statusCode, { error: resolved.error });
      return;
    }

    const actionName: CockpitActionName = parsed.data.action;
    const result = await runCockpitAction(resolved.workspaceRoot, actionName);
    sendJson(res, result.ok ? 200 : 400, result);
    return;
  }

  sendJson(res, 404, { error: 'Route not found.' });
}

export function createWebPreviewServer(options?: WebPreviewServerOptions): Server {
  const baseWorkspaceRoot = options?.baseWorkspaceRoot ?? process.cwd();
  return createServer((req, res) => {
    void handleRequest(req, res, baseWorkspaceRoot).catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`[VibeGuard Web] Unhandled request error: ${message}\n`);
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'Internal server error.' });
      }
    });
  });
}

function resolvePort(): number {
  const raw = process.env.PORT?.trim();
  if (!raw) {
    return DEFAULT_PORT;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 65535) {
    return DEFAULT_PORT;
  }
  return parsed;
}

if (typeof require !== 'undefined' && require.main === module) {
  const port = resolvePort();
  const host = process.env.HOST?.trim() || DEFAULT_HOST;
  const server = createWebPreviewServer();
  server.listen(port, host, () => {
    process.stdout.write(`VibeGuard Cockpit web preview listening on http://${host}:${port}\n`);
  });
}
