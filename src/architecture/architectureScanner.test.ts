import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildFocusSubgraph,
  extractExportedSymbols,
  findStronglyConnectedComponents,
  scanWorkspaceArchitecture,
} from './architectureScanner';

describe('architectureScanner', () => {
  const tempDirs: string[] = [];

  async function createTempWorkspace(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'vibeguard-arch-'));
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

  it('classifies files into modules and layers, extracts exports, and builds edges', async () => {
    const root = await createTempWorkspace();
    await mkdir(path.join(root, 'src/components'), { recursive: true });
    await mkdir(path.join(root, 'src/api'), { recursive: true });
    await mkdir(path.join(root, 'src/db'), { recursive: true });

    await writeFile(
      path.join(root, 'package.json'),
      JSON.stringify({
        dependencies: {
          react: '^18.0.0',
          express: '^4.0.0',
          openai: '^4.0.0',
          stripe: '^14.0.0',
        },
      }),
      'utf8',
    );

    await writeFile(
      path.join(root, 'src/components/CheckoutButton.tsx'),
      `import React from 'react';
export function CheckoutButton() {
  return <button onClick={() => fetch('https://api.example.com/pay')}>Pay</button>;
}`,
      'utf8',
    );

    await writeFile(
      path.join(root, 'src/db/client.ts'),
      `import { PrismaClient } from '@prisma/client';
export interface DbConfig { url: string; }
export const db = new PrismaClient();`,
      'utf8',
    );

    await writeFile(
      path.join(root, 'src/api/checkout.ts'),
      `import express from 'express';
import OpenAI from 'openai';
import { db } from '../db/client';
export const router = express.Router();
export { db, OpenAI };`,
      'utf8',
    );

    const graph = await scanWorkspaceArchitecture(root);

    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    expect(byId.get('src/components/CheckoutButton.tsx')?.layer).toBe('frontend');
    expect(byId.get('src/api/checkout.ts')?.layer).toBe('backend');
    expect(byId.get('src/db/client.ts')?.layer).toBe('database');
    expect(byId.get('external:openai')?.layer).toBe('external');

    expect(byId.get('src/db/client.ts')?.exports).toEqual([
      { name: 'DbConfig', kind: 'interface', line: 2 },
      { name: 'db', kind: 'variable', line: 3 },
    ]);

    expect(graph.modules.some((m) => m.id === 'src/components')).toBe(true);
    expect(graph.modules.some((m) => m.id === 'src/api')).toBe(true);
    expect(graph.modules.some((m) => m.id === 'src/db')).toBe(true);

    expect(graph.moduleEdges).toContainEqual(
      expect.objectContaining({ from: 'src/api', to: 'src/db', weight: 1 }),
    );
  });

  it('scans more than 300 files without hitting the old 248-file cap', async () => {
    const root = await createTempWorkspace();
    await mkdir(path.join(root, 'src/features/bulk'), { recursive: true });

    const writes: Promise<void>[] = [];
    for (let i = 0; i < 310; i += 1) {
      writes.push(
        writeFile(
          path.join(root, `src/features/bulk/item${i}.ts`),
          `export const item${i} = ${i};`,
          'utf8',
        ),
      );
    }
    await Promise.all(writes);

    const graph = await scanWorkspaceArchitecture(root);
    expect(graph.stats.totalFilesScanned).toBe(310);
    expect(graph.stats.truncated).toBe(false);
    expect(graph.modules.find((m) => m.id === 'src/features/bulk')?.fileCount).toBe(310);
  });

  it('detects dependency cycles using Tarjan SCC at both file and module level', async () => {
    const root = await createTempWorkspace();
    await mkdir(path.join(root, 'src/alpha'), { recursive: true });
    await mkdir(path.join(root, 'src/beta'), { recursive: true });

    await writeFile(
      path.join(root, 'src/alpha/a.ts'),
      `import { b } from '../beta/b';\nexport const a = () => b;`,
      'utf8',
    );
    await writeFile(
      path.join(root, 'src/beta/b.ts'),
      `import { a } from '../alpha/a';\nexport const b = () => a;`,
      'utf8',
    );

    const graph = await scanWorkspaceArchitecture(root);
    expect(graph.fileCycles).toEqual([['src/alpha/a.ts', 'src/beta/b.ts']]);
    expect(graph.moduleCycles).toEqual([['src/alpha', 'src/beta']]);
    expect(graph.edges.every((e) => e.isCycle === true)).toBe(true);

    const sccs = findStronglyConnectedComponents(
      ['x', 'y', 'z'],
      [
        { from: 'x', to: 'y' },
        { from: 'y', to: 'x' },
        { from: 'y', to: 'z' },
      ],
    );
    expect(sccs).toEqual([['x', 'y']]);
  });

  it('extracts exported symbols with kinds and line numbers', () => {
    const symbols = extractExportedSymbols(
      [
        'export function greet() {}',
        'export class Service {}',
        'export interface User { id: string }',
        'export type Role = "admin" | "user";',
        'export const VERSION = 1;',
        'export default function Main() {}',
      ].join('\n'),
    );

    expect(symbols).toEqual([
      { name: 'greet', kind: 'function', line: 1 },
      { name: 'Service', kind: 'class', line: 2 },
      { name: 'User', kind: 'interface', line: 3 },
      { name: 'Role', kind: 'type', line: 4 },
      { name: 'VERSION', kind: 'variable', line: 5 },
      { name: 'Main', kind: 'default', line: 6 },
    ]);
  });

  it('builds a Focus subgraph respecting depth 1 vs depth 2', async () => {
    const root = await createTempWorkspace();
    await mkdir(path.join(root, 'src/core'), { recursive: true });

    await writeFile(
      path.join(root, 'src/core/caller2.ts'),
      `import { caller1 } from './caller1';\nexport const c2 = caller1;`,
      'utf8',
    );
    await writeFile(
      path.join(root, 'src/core/caller1.ts'),
      `import { target } from './target';\nexport const caller1 = target;`,
      'utf8',
    );
    await writeFile(
      path.join(root, 'src/core/target.ts'),
      `import { dep1 } from './dep1';\nexport const target = dep1;`,
      'utf8',
    );
    await writeFile(
      path.join(root, 'src/core/dep1.ts'),
      `import { dep2 } from './dep2';\nexport const dep1 = dep2;`,
      'utf8',
    );
    await writeFile(path.join(root, 'src/core/dep2.ts'), `export const dep2 = 42;`, 'utf8');

    const graph = await scanWorkspaceArchitecture(root);

    const depth1 = buildFocusSubgraph(graph, 'src/core/target.ts', 1);
    expect(depth1.nodes.map((n) => n.id).sort()).toEqual([
      'src/core/caller1.ts',
      'src/core/dep1.ts',
      'src/core/target.ts',
    ]);
    expect(depth1.rankByNode).toEqual({
      'src/core/target.ts': 0,
      'src/core/caller1.ts': -1,
      'src/core/dep1.ts': 1,
    });

    const depth2 = buildFocusSubgraph(graph, 'src/core/target.ts', 2);
    expect(depth2.nodes.map((n) => n.id).sort()).toEqual([
      'src/core/caller1.ts',
      'src/core/caller2.ts',
      'src/core/dep1.ts',
      'src/core/dep2.ts',
      'src/core/target.ts',
    ]);
    expect(depth2.rankByNode['src/core/caller2.ts']).toBe(-2);
    expect(depth2.rankByNode['src/core/dep2.ts']).toBe(2);
  });

  it('ignores node_modules, .git, .worktrees, dist, .next, build, coverage, and .vscode', async () => {
    const root = await createTempWorkspace();
    await mkdir(path.join(root, 'node_modules/pkg'), { recursive: true });
    await mkdir(path.join(root, '.git/objects'), { recursive: true });
    await mkdir(path.join(root, '.worktrees/feat-x/src'), { recursive: true });
    await mkdir(path.join(root, '.turbo'), { recursive: true });
    await mkdir(path.join(root, '.cache'), { recursive: true });
    await mkdir(path.join(root, '.parcel-cache'), { recursive: true });
    await mkdir(path.join(root, 'dist'), { recursive: true });
    await mkdir(path.join(root, '.vscode'), { recursive: true });
    await mkdir(path.join(root, 'src/pages'), { recursive: true });

    await writeFile(
      path.join(root, 'node_modules/pkg/index.tsx'),
      'export const A = () => null;',
      'utf8',
    );
    await writeFile(path.join(root, '.git/objects/head.ts'), 'export const B = 1;', 'utf8');
    await writeFile(path.join(root, '.worktrees/feat-x/src/dup.ts'), 'export const W = 1;', 'utf8');
    await writeFile(path.join(root, '.turbo/cache.ts'), 'export const T = 1;', 'utf8');
    await writeFile(path.join(root, '.cache/tmp.ts'), 'export const C1 = 1;', 'utf8');
    await writeFile(path.join(root, '.parcel-cache/tmp.ts'), 'export const P1 = 1;', 'utf8');
    await writeFile(path.join(root, 'dist/server.js'), 'const http = require("http");', 'utf8');
    await writeFile(path.join(root, '.vscode/ext.ts'), 'export const C = 1;', 'utf8');
    await writeFile(
      path.join(root, 'src/pages/index.tsx'),
      'export default function Home() { return null; }',
      'utf8',
    );

    const graph = await scanWorkspaceArchitecture(root);
    expect(graph.nodes).toHaveLength(1);
    expect(graph.nodes[0]?.id).toBe('src/pages/index.tsx');
    expect(graph.stats.totalFilesScanned).toBe(1);
  });
});
