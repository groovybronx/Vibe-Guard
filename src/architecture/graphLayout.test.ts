import { describe, expect, it } from 'vitest';
import type { FocusSubgraph, ModuleEdge, ModuleUnit } from './architectureScanner';
import { layoutFocusGraph, layoutModulesGraph } from './graphLayout';

describe('graphLayout', () => {
  it('places module nodes without overlap and generates cycle bounding boxes without infinite loops', () => {
    const modules: ModuleUnit[] = [
      { id: 'src/ui', label: 'src/ui', role: 'frontend', fileIds: ['a'], fileCount: 1 },
      { id: 'src/api', label: 'src/api', role: 'backend', fileIds: ['b'], fileCount: 1 },
      { id: 'src/auth', label: 'src/auth', role: 'backend', fileIds: ['c'], fileCount: 1 },
      { id: 'src/db', label: 'src/db', role: 'database', fileIds: ['d'], fileCount: 1 },
    ];
    const edges: ModuleEdge[] = [
      { from: 'src/ui', to: 'src/api', weight: 2, isCycle: false, edgeKind: 'cross' },
      { from: 'src/api', to: 'src/auth', weight: 1, isCycle: true, edgeKind: 'local' },
      { from: 'src/auth', to: 'src/api', weight: 1, isCycle: true, edgeKind: 'local' },
      { from: 'src/api', to: 'src/db', weight: 3, isCycle: false, edgeKind: 'cross' },
    ];
    const cycles = [['src/api', 'src/auth']];

    const layout = layoutModulesGraph(modules, edges, cycles);
    const placed = Object.values(layout.nodes);
    expect(placed).toHaveLength(4);
    expect(layout.edges).toHaveLength(4);
    expect(layout.cycleBoxes).toHaveLength(1);

    // Verify no two nodes overlap
    for (let i = 0; i < placed.length; i += 1) {
      for (let j = i + 1; j < placed.length; j += 1) {
        const a = placed[i]!;
        const b = placed[j]!;
        const overlapsX = a.x < b.x + b.width && a.x + a.width > b.x;
        const overlapsY = a.y < b.y + b.height && a.y + a.height > b.y;
        expect(overlapsX && overlapsY).toBe(false);
      }
    }
  });

  it('lays out a Focus subgraph left-to-right around the focal file', () => {
    const subgraph: FocusSubgraph = {
      targetId: 'src/target.ts',
      depth: 1,
      nodes: [
        {
          id: 'src/caller.ts',
          label: 'caller.ts',
          layer: 'frontend',
          role: 'frontend',
          moduleId: 'src',
          filePath: 'src/caller.ts',
          kind: 'file',
          exports: [],
        },
        {
          id: 'src/target.ts',
          label: 'target.ts',
          layer: 'backend',
          role: 'backend',
          moduleId: 'src',
          filePath: 'src/target.ts',
          kind: 'file',
          exports: [],
        },
        {
          id: 'src/dep.ts',
          label: 'dep.ts',
          layer: 'database',
          role: 'database',
          moduleId: 'src',
          filePath: 'src/dep.ts',
          kind: 'file',
          exports: [],
        },
      ],
      edges: [
        { from: 'src/caller.ts', to: 'src/target.ts', isCycle: false },
        { from: 'src/target.ts', to: 'src/dep.ts', isCycle: false },
      ],
      rankByNode: {
        'src/caller.ts': -1,
        'src/target.ts': 0,
        'src/dep.ts': 1,
      },
      incomingIds: ['src/caller.ts'],
      outgoingIds: ['src/dep.ts'],
    };

    const layout = layoutFocusGraph(subgraph);
    const caller = layout.nodes['src/caller.ts']!;
    const target = layout.nodes['src/target.ts']!;
    const dep = layout.nodes['src/dep.ts']!;

    expect(caller.x).toBeLessThan(target.x);
    expect(target.x).toBeLessThan(dep.x);
    expect(layout.edges).toHaveLength(2);
  });
});
