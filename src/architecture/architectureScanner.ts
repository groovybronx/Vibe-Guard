import { readdir, readFile, stat } from 'node:fs/promises';
import * as path from 'node:path';

export type ArchitectureLayer = 'frontend' | 'backend' | 'database' | 'external';
export type ArchitectureRole = ArchitectureLayer | 'test' | 'tooling' | 'library';
export type ExportSymbolKind = 'function' | 'class' | 'interface' | 'type' | 'variable' | 'default';

export interface ExportedSymbol {
  name: string;
  kind: ExportSymbolKind;
  /** 1-based line number. */
  line: number;
}

export interface ArchitectureNode {
  id: string;
  label: string;
  layer: ArchitectureLayer;
  role: ArchitectureRole;
  moduleId: string;
  filePath?: string;
  kind: 'file' | 'service';
  detail?: string;
  exports: ExportedSymbol[];
}

export interface ArchitectureEdge {
  from: string;
  to: string;
  label?: string;
  isCycle?: boolean;
}

export interface ModuleUnit {
  id: string;
  label: string;
  role: ArchitectureRole;
  fileIds: string[];
  fileCount: number;
}

export interface ModuleEdge {
  from: string;
  to: string;
  weight: number;
  isCycle: boolean;
  edgeKind: 'local' | 'cross' | 'external';
}

export interface ArchitectureStats {
  totalFilesScanned: number;
  frontendCount: number;
  backendCount: number;
  databaseCount: number;
  externalCount: number;
  moduleCount: number;
  edgeCount: number;
  cycleCount: number;
  truncated: boolean;
}

export interface ArchitectureGraph {
  nodes: ArchitectureNode[];
  edges: ArchitectureEdge[];
  modules: ModuleUnit[];
  moduleEdges: ModuleEdge[];
  fileCycles: string[][];
  moduleCycles: string[][];
  stats: ArchitectureStats;
  scannedAt: number;
}

export interface FocusSubgraph {
  targetId: string;
  depth: number;
  nodes: ArchitectureNode[];
  edges: ArchitectureEdge[];
  /** 0 = target, negative = incoming (Imported by), positive = outgoing (Uses). */
  rankByNode: Record<string, number>;
  incomingIds: string[];
  outgoingIds: string[];
}

export interface ScanArchitectureOptions {
  maxFiles?: number;
}

const DEFAULT_MAX_FILES = 3000;
const MAX_FILE_SIZE_BYTES = 256 * 1024;
const READ_BATCH_SIZE = 64;

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.worktrees',
  '.turbo',
  '.cache',
  '.parcel-cache',
  'dist',
  '.next',
  'build',
  'coverage',
  '.vscode',
]);

const SCANNABLE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.vue',
  '.svelte',
  '.html',
  '.css',
  '.scss',
  '.prisma',
  '.sql',
  '.py',
]);

const FRONTEND_EXTENSIONS = new Set(['.tsx', '.jsx', '.vue', '.svelte', '.html', '.css', '.scss']);

const EXTERNAL_SDK_PROVIDERS: ReadonlyArray<{ match: RegExp; id: string; label: string }> = [
  { match: /^openai(?:\/|$)/, id: 'external:openai', label: 'OpenAI API' },
  { match: /^@anthropic-ai\/sdk(?:\/|$)/, id: 'external:anthropic', label: 'Anthropic API' },
  {
    match: /^@google\/(?:genai|generative-ai)(?:\/|$)/,
    id: 'external:gemini',
    label: 'Google Gemini API',
  },
  { match: /^stripe(?:\/|$)/, id: 'external:stripe', label: 'Stripe API' },
  { match: /^(?:@clerk\/|clerk(?:\/|$))/, id: 'external:clerk', label: 'Clerk Auth' },
  { match: /^resend(?:\/|$)/, id: 'external:resend', label: 'Resend Email' },
];

const DB_PACKAGES = new Set([
  'prisma',
  '@prisma/client',
  'drizzle-orm',
  '@supabase/supabase-js',
  'mongoose',
  'pg',
  'sqlite',
  'sqlite3',
  'better-sqlite3',
  'typeorm',
  'sequelize',
  'kysely',
]);

const BACKEND_PACKAGES = new Set([
  'http',
  'https',
  'node:http',
  'node:https',
  'express',
  'fastify',
  'hono',
  'koa',
  'next/server',
  '@nestjs/common',
  'fastapi',
  'flask',
  'django',
]);

const FRONTEND_PACKAGES = new Set([
  'react',
  'react-dom',
  'vue',
  'svelte',
  'next/link',
  'next/navigation',
  'next/router',
]);

const IMPORT_SPECIFIER_REGEX =
  /(?:import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|export\s+(?:[\s\S]*?\s+from\s+)['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\(\s*['"]([^'"]+)['"]\s*\))/g;

const FETCH_HTTPS_REGEX = /\bfetch\(\s*['"`](https:\/\/[^'"`\s/]+)(?:\/[^'"`\s]*)?['"`]/g;

const EXPORT_LINE_REGEX =
  /^\s*export\s+(?:(default)\s+(?:(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|class\s+([A-Za-z_$][\w$]*))?|(?:async\s+)?(function)\s+([A-Za-z_$][\w$]*)|(abstract\s+)?(class)\s+([A-Za-z_$][\w$]*)|(interface)\s+([A-Za-z_$][\w$]*)|(type)\s+([A-Za-z_$][\w$]*)|(const|let|var|enum)\s+([A-Za-z_$][\w$]*))/;

interface ScannedFile {
  relPath: string;
  imports: string[];
  fetchHosts: string[];
  exports: ExportedSymbol[];
}

function normalizeRelPath(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

function isTestFile(relPath: string): boolean {
  const lower = relPath.toLowerCase();
  return (
    /\.(?:test|spec)\.[^.]+$/i.test(lower) ||
    /(?:^|\/)(?:tests?|__tests__|fixtures)(?:\/|$)/.test(lower)
  );
}

function extractImports(content: string): string[] {
  const imports: string[] = [];
  IMPORT_SPECIFIER_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null = IMPORT_SPECIFIER_REGEX.exec(content);
  while (match) {
    const spec = match[1] ?? match[2] ?? match[3] ?? match[4];
    if (spec) {
      imports.push(spec);
    }
    match = IMPORT_SPECIFIER_REGEX.exec(content);
  }
  return imports;
}

function extractFetchHosts(content: string): string[] {
  const hosts = new Set<string>();
  FETCH_HTTPS_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null = FETCH_HTTPS_REGEX.exec(content);
  while (match) {
    const origin = match[1];
    if (origin) {
      try {
        const url = new URL(origin);
        hosts.add(url.hostname);
      } catch {
        // Ignore malformed URLs
      }
    }
    match = FETCH_HTTPS_REGEX.exec(content);
  }
  return Array.from(hosts);
}

export function extractExportedSymbols(content: string): ExportedSymbol[] {
  const symbols: ExportedSymbol[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i];
    if (!lineText || !lineText.includes('export')) {
      continue;
    }
    const match = EXPORT_LINE_REGEX.exec(lineText);
    if (!match) {
      continue;
    }

    const lineNum = i + 1;
    if (match[1] === 'default') {
      const name = match[2] ?? match[3] ?? 'default';
      symbols.push({ name, kind: 'default', line: lineNum });
    } else if (match[4] === 'function' && match[5]) {
      symbols.push({ name: match[5], kind: 'function', line: lineNum });
    } else if (match[7] === 'class' && match[8]) {
      symbols.push({ name: match[8], kind: 'class', line: lineNum });
    } else if (match[9] === 'interface' && match[10]) {
      symbols.push({ name: match[10], kind: 'interface', line: lineNum });
    } else if (match[11] === 'type' && match[12]) {
      symbols.push({ name: match[12], kind: 'type', line: lineNum });
    } else if (match[13] && match[14]) {
      symbols.push({ name: match[14], kind: 'variable', line: lineNum });
    }
  }

  return symbols;
}

function classifyFileRoleAndLayer(
  relPath: string,
  imports: readonly string[],
): { role: ArchitectureRole; layer: ArchitectureLayer } {
  const lower = relPath.toLowerCase();
  const ext = path.posix.extname(lower);
  const base = path.posix.basename(lower);

  if (isTestFile(lower)) {
    return { role: 'test', layer: 'frontend' };
  }

  if (
    /(?:^|\/)(?:scripts|tools|config)(?:\/|$)/.test(lower) ||
    /^(?:vite|vitest|webpack|esbuild|tailwind|postcss|eslint|tsconfig).*\.[^.]+$/.test(base)
  ) {
    return { role: 'tooling', layer: 'backend' };
  }

  const isBackendPath =
    /(?:^|\/)(?:api|routes|controllers|middleware|middlewares|server|backend)(?:\/|$)/.test(
      lower,
    ) ||
    /^server\.(?:ts|js|mjs|cjs|py)$/.test(base) ||
    /^route\.(?:ts|js)$/.test(base);

  const isDatabasePath =
    /(?:^|\/)(?:migrations|db|prisma|drizzle)(?:\/|$)/.test(lower) ||
    ext === '.prisma' ||
    ext === '.sql' ||
    /^(?:schema|database|db|prisma|drizzle)\.(?:ts|js|mjs|cjs|py)$/.test(base);

  const isFrontendPath =
    FRONTEND_EXTENSIONS.has(ext) ||
    /(?:^|\/)(?:components|pages|app|views|ui|public|frontend|client)(?:\/|$)/.test(lower);

  if (isBackendPath) {
    return { role: 'backend', layer: 'backend' };
  }
  if (isDatabasePath) {
    return { role: 'database', layer: 'database' };
  }
  if (isFrontendPath) {
    return { role: 'frontend', layer: 'frontend' };
  }

  for (const imp of imports) {
    if (BACKEND_PACKAGES.has(imp)) {
      return { role: 'backend', layer: 'backend' };
    }
  }
  for (const imp of imports) {
    if (DB_PACKAGES.has(imp)) {
      return { role: 'database', layer: 'database' };
    }
  }
  for (const imp of imports) {
    if (FRONTEND_PACKAGES.has(imp)) {
      return { role: 'frontend', layer: 'frontend' };
    }
  }

  return { role: 'library', layer: 'backend' };
}

/**
 * Derives a high-level logical module unit id from a relative file path.
 * E.g. `src/features/collections/Card.tsx` -> `src/features/collections`,
 * `src/services/auth.ts` -> `src/services`, `tests/foo.test.ts` -> `tests`.
 */
export function inferModuleId(relPath: string): string {
  const dir = path.posix.dirname(relPath);
  if (dir === '.' || dir === '') {
    return '(root)';
  }
  const parts = dir.split('/').filter((p) => p.length > 0);
  if (parts.length <= 2) {
    return parts.join('/');
  }
  if (
    (parts[0] === 'src' || parts[0] === 'app' || parts[0] === 'packages') &&
    (parts[1] === 'features' || parts[1] === 'modules' || parts[1] === 'domains')
  ) {
    return parts.slice(0, 3).join('/');
  }
  return parts.slice(0, 2).join('/');
}

function resolveLocalImport(
  fromRelPath: string,
  specifier: string,
  knownFiles: ReadonlySet<string>,
): string | null {
  if (!specifier.startsWith('.')) {
    return null;
  }

  const fromDir = path.posix.dirname(fromRelPath);
  const joined = path.posix.normalize(path.posix.join(fromDir, specifier));

  const candidates = [
    joined,
    `${joined}.ts`,
    `${joined}.tsx`,
    `${joined}.js`,
    `${joined}.jsx`,
    `${joined}.vue`,
    `${joined}.svelte`,
    path.posix.join(joined, 'index.ts'),
    path.posix.join(joined, 'index.tsx'),
    path.posix.join(joined, 'index.js'),
    path.posix.join(joined, 'index.jsx'),
  ];

  for (const candidate of candidates) {
    if (knownFiles.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Tarjan's Strongly Connected Components algorithm.
 * Returns only cycles (SCCs with >= 2 nodes, or self-loops).
 */
export function findStronglyConnectedComponents(
  nodeIds: readonly string[],
  edges: ReadonlyArray<{ from: string; to: string }>,
): string[][] {
  const adj = new Map<string, string[]>();
  for (const id of nodeIds) {
    adj.set(id, []);
  }
  for (const edge of edges) {
    const list = adj.get(edge.from);
    if (list && adj.has(edge.to)) {
      list.push(edge.to);
    }
  }

  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cycles: string[][] = [];

  function strongConnect(v: string): void {
    indices.set(v, index);
    lowlink.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);

    const neighbors = adj.get(v) ?? [];
    for (const w of neighbors) {
      if (!indices.has(w)) {
        strongConnect(w);
        const vLow = lowlink.get(v) ?? 0;
        const wLow = lowlink.get(w) ?? 0;
        lowlink.set(v, Math.min(vLow, wLow));
      } else if (onStack.has(w)) {
        const vLow = lowlink.get(v) ?? 0;
        const wIdx = indices.get(w) ?? 0;
        lowlink.set(v, Math.min(vLow, wIdx));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc: string[] = [];
      let w = '';
      do {
        w = stack.pop() ?? '';
        onStack.delete(w);
        if (w) {
          scc.push(w);
        }
      } while (w && w !== v);

      if (scc.length > 1) {
        cycles.push(scc.sort());
      }
    }
  }

  for (const id of nodeIds) {
    if (!indices.has(id)) {
      strongConnect(id);
    }
  }

  return cycles;
}

async function collectWorkspaceFiles(
  workspaceRoot: string,
  maxFiles: number,
): Promise<{ files: string[]; truncated: boolean }> {
  const collected: string[] = [];
  let truncated = false;

  async function walk(currentDir: string): Promise<void> {
    if (collected.length >= maxFiles) {
      truncated = true;
      return;
    }

    let entries;
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (collected.length >= maxFiles) {
        truncated = true;
        return;
      }

      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          await walk(path.join(currentDir, entry.name));
        }
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      const fullPath = path.join(currentDir, entry.name);
      const relPath = normalizeRelPath(path.relative(workspaceRoot, fullPath));
      const ext = path.posix.extname(relPath).toLowerCase();

      if (!SCANNABLE_EXTENSIONS.has(ext)) {
        continue;
      }

      collected.push(relPath);
    }
  }

  await walk(workspaceRoot);
  return { files: collected, truncated };
}

async function readPackageDependencies(workspaceRoot: string): Promise<string[]> {
  try {
    const raw = await readFile(path.join(workspaceRoot, 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as {
      dependencies?: Record<string, unknown>;
      devDependencies?: Record<string, unknown>;
    };
    return [
      ...Object.keys(parsed.dependencies ?? {}),
      ...Object.keys(parsed.devDependencies ?? {}),
    ];
  } catch {
    return [];
  }
}

function dominantRole(roles: readonly ArchitectureRole[]): ArchitectureRole {
  const priority: readonly ArchitectureRole[] = [
    'frontend',
    'backend',
    'database',
    'external',
    'library',
    'test',
    'tooling',
  ];
  const counts = new Map<ArchitectureRole, number>();
  for (const r of roles) {
    counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  let best: ArchitectureRole = roles[0] ?? 'library';
  let bestScore = -1;
  for (const r of priority) {
    const c = counts.get(r) ?? 0;
    if (c > bestScore) {
      bestScore = c;
      best = r;
    }
  }
  return best;
}

/**
 * Scans a workspace locally in async batches (up to 3,000 files by default),
 * extracts imports, exported symbols, logical modules, and dependency cycles.
 */
export async function scanWorkspaceArchitecture(
  workspaceRoot: string,
  options: ScanArchitectureOptions = {},
): Promise<ArchitectureGraph> {
  const maxFiles = Math.max(1, options.maxFiles ?? DEFAULT_MAX_FILES);
  const { files, truncated } = await collectWorkspaceFiles(workspaceRoot, maxFiles);
  const scannedFiles: ScannedFile[] = [];

  for (let i = 0; i < files.length; i += READ_BATCH_SIZE) {
    const batch = files.slice(i, i + READ_BATCH_SIZE);
    const batchResults = await Promise.all(
      batch.map(async (relPath): Promise<ScannedFile | null> => {
        const fullPath = path.join(workspaceRoot, relPath);
        try {
          const fileStat = await stat(fullPath);
          if (fileStat.size > MAX_FILE_SIZE_BYTES) {
            return null;
          }
          const content = await readFile(fullPath, 'utf8');
          return {
            relPath,
            imports: extractImports(content),
            fetchHosts: extractFetchHosts(content),
            exports: extractExportedSymbols(content),
          };
        } catch {
          return null;
        }
      }),
    );

    for (const item of batchResults) {
      if (item) {
        scannedFiles.push(item);
      }
    }
  }

  const nodeMap = new Map<string, ArchitectureNode>();
  const edgeSet = new Set<string>();
  const edges: ArchitectureEdge[] = [];

  const addEdge = (from: string, to: string, label?: string): void => {
    if (from === to) {
      return;
    }
    const key = `${from}->${to}`;
    if (edgeSet.has(key)) {
      return;
    }
    edgeSet.add(key);
    edges.push({ from, to, label });
  };

  for (const file of scannedFiles) {
    const { role, layer } = classifyFileRoleAndLayer(file.relPath, file.imports);
    const moduleId = inferModuleId(file.relPath);
    nodeMap.set(file.relPath, {
      id: file.relPath,
      label: path.posix.basename(file.relPath),
      layer,
      role,
      moduleId,
      filePath: file.relPath,
      kind: 'file',
      detail: file.relPath,
      exports: file.exports,
    });
  }

  const knownFileNodeIds = new Set(nodeMap.keys());

  for (const file of scannedFiles) {
    if (!knownFileNodeIds.has(file.relPath)) {
      continue;
    }

    for (const imp of file.imports) {
      const targetFile = resolveLocalImport(file.relPath, imp, knownFileNodeIds);
      if (targetFile) {
        addEdge(file.relPath, targetFile);
        continue;
      }

      for (const provider of EXTERNAL_SDK_PROVIDERS) {
        if (provider.match.test(imp)) {
          if (!nodeMap.has(provider.id)) {
            nodeMap.set(provider.id, {
              id: provider.id,
              label: provider.label,
              layer: 'external',
              role: 'external',
              moduleId: 'external',
              kind: 'service',
              detail: imp,
              exports: [],
            });
          }
          addEdge(file.relPath, provider.id);
        }
      }
    }

    for (const host of file.fetchHosts) {
      const extId = `external:https://${host}`;
      if (!nodeMap.has(extId)) {
        nodeMap.set(extId, {
          id: extId,
          label: host,
          layer: 'external',
          role: 'external',
          moduleId: 'external',
          kind: 'service',
          detail: `https://${host}`,
          exports: [],
        });
      }
      addEdge(file.relPath, extId);
    }
  }

  const pkgDeps = await readPackageDependencies(workspaceRoot);
  for (const dep of pkgDeps) {
    for (const provider of EXTERNAL_SDK_PROVIDERS) {
      if (provider.match.test(dep) && !nodeMap.has(provider.id)) {
        nodeMap.set(provider.id, {
          id: provider.id,
          label: provider.label,
          layer: 'external',
          role: 'external',
          moduleId: 'external',
          kind: 'service',
          detail: dep,
          exports: [],
        });
      }
    }
  }

  const nodes = Array.from(nodeMap.values());

  // File-level cycle detection
  const fileCycles = findStronglyConnectedComponents(
    nodes.map((n) => n.id),
    edges,
  );
  const fileCycleSets = fileCycles.map((c) => new Set(c));
  for (const edge of edges) {
    edge.isCycle = fileCycleSets.some((set) => set.has(edge.from) && set.has(edge.to));
  }

  // Module aggregation
  const moduleGroups = new Map<string, ArchitectureNode[]>();
  for (const node of nodes) {
    const list = moduleGroups.get(node.moduleId);
    if (list) {
      list.push(node);
    } else {
      moduleGroups.set(node.moduleId, [node]);
    }
  }

  const modules: ModuleUnit[] = Array.from(moduleGroups.entries())
    .map(([id, modNodes]) => ({
      id,
      label: id,
      role: dominantRole(modNodes.map((n) => n.role)),
      fileIds: modNodes.map((n) => n.id),
      fileCount: modNodes.length,
    }))
    .sort((a, b) => b.fileCount - a.fileCount || a.id.localeCompare(b.id));

  const moduleRoleMap = new Map(modules.map((m) => [m.id, m.role]));
  const moduleEdgeWeights = new Map<string, { from: string; to: string; weight: number }>();

  for (const edge of edges) {
    const fromNode = nodeMap.get(edge.from);
    const toNode = nodeMap.get(edge.to);
    if (!fromNode || !toNode) {
      continue;
    }
    if (fromNode.moduleId === toNode.moduleId) {
      continue;
    }
    const key = `${fromNode.moduleId}->${toNode.moduleId}`;
    const existing = moduleEdgeWeights.get(key);
    if (existing) {
      existing.weight += 1;
    } else {
      moduleEdgeWeights.set(key, {
        from: fromNode.moduleId,
        to: toNode.moduleId,
        weight: 1,
      });
    }
  }

  const rawModuleEdges = Array.from(moduleEdgeWeights.values());
  const moduleCycles = findStronglyConnectedComponents(
    modules.map((m) => m.id),
    rawModuleEdges,
  );
  const moduleCycleSets = moduleCycles.map((c) => new Set(c));

  const moduleEdges: ModuleEdge[] = rawModuleEdges.map((me) => {
    const fromRole = moduleRoleMap.get(me.from);
    const toRole = moduleRoleMap.get(me.to);
    let edgeKind: 'local' | 'cross' | 'external' = 'local';
    if (fromRole === 'external' || toRole === 'external') {
      edgeKind = 'external';
    } else if (fromRole && toRole && fromRole !== toRole) {
      edgeKind = 'cross';
    }
    const isCycle = moduleCycleSets.some((set) => set.has(me.from) && set.has(me.to));
    return {
      from: me.from,
      to: me.to,
      weight: me.weight,
      isCycle,
      edgeKind,
    };
  });

  return {
    nodes,
    edges,
    modules,
    moduleEdges,
    fileCycles,
    moduleCycles,
    stats: {
      totalFilesScanned: scannedFiles.length,
      frontendCount: nodes.filter((n) => n.role === 'frontend').length,
      backendCount: nodes.filter((n) => n.role === 'backend').length,
      databaseCount: nodes.filter((n) => n.role === 'database').length,
      externalCount: nodes.filter((n) => n.role === 'external').length,
      moduleCount: modules.length,
      edgeCount: edges.length,
      cycleCount: moduleCycles.length + fileCycles.length,
      truncated,
    },
    scannedAt: Date.now(),
  };
}

/**
 * Extracts a focused neighborhood subgraph around `targetId` up to `depth` hops (clamped 1..4).
 */
export function buildFocusSubgraph(
  graph: ArchitectureGraph,
  targetId: string,
  depth = 1,
): FocusSubgraph {
  const clampedDepth = Math.min(4, Math.max(1, Math.round(depth)));
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

  if (!nodeById.has(targetId)) {
    return {
      targetId,
      depth: clampedDepth,
      nodes: [],
      edges: [],
      rankByNode: {},
      incomingIds: [],
      outgoingIds: [],
    };
  }

  const outAdj = new Map<string, string[]>();
  const inAdj = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const outList = outAdj.get(edge.from) ?? [];
    outList.push(edge.to);
    outAdj.set(edge.from, outList);

    const inList = inAdj.get(edge.to) ?? [];
    inList.push(edge.from);
    inAdj.set(edge.to, inList);
  }

  const rankByNode: Record<string, number> = { [targetId]: 0 };
  const included = new Set<string>([targetId]);

  // BFS outgoing (positive ranks 1..depth)
  const outQueue: Array<{ id: string; dist: number }> = [{ id: targetId, dist: 0 }];
  const outVisited = new Set<string>([targetId]);
  while (outQueue.length > 0) {
    const current = outQueue.shift();
    if (!current || current.dist >= clampedDepth) {
      continue;
    }
    for (const next of outAdj.get(current.id) ?? []) {
      if (!outVisited.has(next)) {
        outVisited.add(next);
        included.add(next);
        if (rankByNode[next] === undefined) {
          rankByNode[next] = current.dist + 1;
        }
        outQueue.push({ id: next, dist: current.dist + 1 });
      }
    }
  }

  // BFS incoming (negative ranks -1..-depth)
  const inQueue: Array<{ id: string; dist: number }> = [{ id: targetId, dist: 0 }];
  const inVisited = new Set<string>([targetId]);
  while (inQueue.length > 0) {
    const current = inQueue.shift();
    if (!current || current.dist >= clampedDepth) {
      continue;
    }
    for (const prev of inAdj.get(current.id) ?? []) {
      if (!inVisited.has(prev)) {
        inVisited.add(prev);
        included.add(prev);
        if (rankByNode[prev] === undefined) {
          rankByNode[prev] = -(current.dist + 1);
        }
        inQueue.push({ id: prev, dist: current.dist + 1 });
      }
    }
  }

  const nodes = Array.from(included)
    .map((id) => nodeById.get(id))
    .filter((n): n is ArchitectureNode => Boolean(n));

  const edges = graph.edges.filter((e) => included.has(e.from) && included.has(e.to));

  const incomingIds = Array.from(new Set(inAdj.get(targetId) ?? []));
  const outgoingIds = Array.from(new Set(outAdj.get(targetId) ?? []));

  return {
    targetId,
    depth: clampedDepth,
    nodes,
    edges,
    rankByNode,
    incomingIds,
    outgoingIds,
  };
}
