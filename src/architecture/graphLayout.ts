import type {
  ArchitectureRole,
  FocusSubgraph,
  ModuleEdge,
  ModuleUnit,
} from './architectureScanner';

export interface LayoutNode {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rank: number;
  order: number;
}

export interface LayoutEdge {
  from: string;
  to: string;
  path: string;
  labelX?: number;
  labelY?: number;
  weight?: number;
  isCycle: boolean;
  edgeKind: 'local' | 'cross' | 'external';
}

export interface CycleBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  memberIds: string[];
}

export interface GraphLayoutResult {
  width: number;
  height: number;
  nodes: Record<string, LayoutNode>;
  edges: LayoutEdge[];
  cycleBoxes: CycleBox[];
}

const ROLE_BASE_RANK: Record<ArchitectureRole, number> = {
  frontend: 0,
  test: 0,
  backend: 1,
  library: 1,
  tooling: 1,
  database: 2,
  external: 3,
};

function computeBezierTD(
  from: LayoutNode,
  to: LayoutNode,
): {
  path: string;
  labelX: number;
  labelY: number;
} {
  const sameRank = Math.abs(from.y - to.y) < 10;
  if (sameRank) {
    const goRight = from.x <= to.x;
    const sx = goRight ? from.x + from.width : from.x;
    const ex = goRight ? to.x : to.x + to.width;
    const sy = from.y + from.height / 2;
    const ey = to.y + to.height / 2;
    const arcY = sy - 36;
    return {
      path: `M ${sx} ${sy} C ${sx} ${arcY}, ${ex} ${arcY}, ${ex} ${ey}`,
      labelX: (sx + ex) / 2,
      labelY: arcY + 6,
    };
  }

  const topToBottom = from.y < to.y;
  if (topToBottom) {
    const sx = from.x + from.width / 2;
    const sy = from.y + from.height;
    const ex = to.x + to.width / 2;
    const ey = to.y;
    const dy = Math.max(32, Math.abs(ey - sy) * 0.48);
    return {
      path: `M ${sx} ${sy} C ${sx} ${sy + dy}, ${ex} ${ey - dy}, ${ex} ${ey}`,
      labelX: (sx + ex) / 2,
      labelY: (sy + ey) / 2,
    };
  }

  // Back-edge (cycle going upward): route cleanly on the right side
  const sx = from.x + from.width;
  const sy = from.y + from.height / 2;
  const ex = to.x + to.width;
  const ey = to.y + to.height / 2;
  const ctrlX = Math.max(sx, ex) + 56;
  return {
    path: `M ${sx} ${sy} C ${ctrlX} ${sy}, ${ctrlX} ${ey}, ${ex} ${ey}`,
    labelX: ctrlX - 10,
    labelY: (sy + ey) / 2,
  };
}

function computeBezierLR(from: LayoutNode, to: LayoutNode): string {
  const leftToRight = from.x + from.width <= to.x + 10;
  if (leftToRight) {
    const sx = from.x + from.width;
    const sy = from.y + from.height / 2;
    const ex = to.x;
    const ey = to.y + to.height / 2;
    const dx = Math.max(36, Math.abs(ex - sx) * 0.45);
    return `M ${sx} ${sy} C ${sx + dx} ${sy}, ${ex - dx} ${ey}, ${ex} ${ey}`;
  }

  // Same rank or back-edge: route above
  const sx = from.x + from.width / 2;
  const sy = from.y;
  const ex = to.x + to.width / 2;
  const ey = to.y;
  const ctrlY = Math.min(sy, ey) - 42;
  return `M ${sx} ${sy} C ${sx} ${ctrlY}, ${ex} ${ctrlY}, ${ex} ${ey}`;
}

/**
 * Computes a cycle-safe 2D Sugiyama-style top-down hierarchical layout for Module units.
 */
export function layoutModulesGraph(
  modules: readonly ModuleUnit[],
  moduleEdges: readonly ModuleEdge[],
  moduleCycles: readonly string[][],
): GraphLayoutResult {
  if (modules.length === 0) {
    return { width: 400, height: 240, nodes: {}, edges: [], cycleBoxes: [] };
  }

  const NODE_W = 210;
  const NODE_H = 68;
  const GAP_X = 76;
  const GAP_Y = 92;
  const PADDING = 48;

  const moduleMap = new Map(modules.map((m) => [m.id, m]));
  const adj = new Map<string, string[]>();
  for (const m of modules) {
    adj.set(m.id, []);
  }
  for (const e of moduleEdges) {
    if (moduleMap.has(e.from) && moduleMap.has(e.to)) {
      adj.get(e.from)?.push(e.to);
    }
  }

  // Break cycles via DFS to build a strict DAG for topological rank assignment
  const visitState = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const dagAdj = new Map<string, string[]>();
  for (const m of modules) {
    dagAdj.set(m.id, []);
    visitState.set(m.id, 0);
  }

  function dfs(u: string): void {
    visitState.set(u, 1);
    for (const v of adj.get(u) ?? []) {
      const state = visitState.get(v) ?? 0;
      if (state === 0) {
        dagAdj.get(u)?.push(v);
        dfs(v);
      } else if (state === 2) {
        dagAdj.get(u)?.push(v);
      }
      // state === 1 is a back-edge (cycle), skipped in DAG
    }
    visitState.set(u, 2);
  }

  for (const m of modules) {
    if (visitState.get(m.id) === 0) {
      dfs(m.id);
    }
  }

  // Assign ranks via longest path in DAG, seeded by role rank
  const rankMap = new Map<string, number>();
  for (const m of modules) {
    rankMap.set(m.id, ROLE_BASE_RANK[m.role]);
  }

  // Topological relaxation (at most |V| passes)
  for (let pass = 0; pass < modules.length; pass += 1) {
    let changed = false;
    for (const [u, neighbors] of dagAdj.entries()) {
      const uRank = rankMap.get(u) ?? 0;
      for (const v of neighbors) {
        const vRank = rankMap.get(v) ?? 0;
        if (vRank <= uRank) {
          rankMap.set(v, uRank + 1);
          changed = true;
        }
      }
    }
    if (!changed) {
      break;
    }
  }

  // Group nodes by rank
  const ranks = new Map<number, string[]>();
  for (const m of modules) {
    const r = rankMap.get(m.id) ?? 0;
    const list = ranks.get(r) ?? [];
    list.push(m.id);
    ranks.set(r, list);
  }

  const sortedRankKeys = Array.from(ranks.keys()).sort((a, b) => a - b);

  // Simple barycenter crossing reduction (2 passes)
  for (let pass = 0; pass < 2; pass += 1) {
    for (let ri = 1; ri < sortedRankKeys.length; ri += 1) {
      const rKey = sortedRankKeys[ri];
      const prevRankKey = sortedRankKeys[ri - 1];
      if (rKey === undefined || prevRankKey === undefined) {
        continue;
      }
      const prevList = ranks.get(prevRankKey) ?? [];
      const prevIndex = new Map(prevList.map((id, idx) => [id, idx]));
      const currList = ranks.get(rKey) ?? [];

      currList.sort((a, b) => {
        const aParents = moduleEdges
          .filter((e) => e.to === a && prevIndex.has(e.from))
          .map((e) => prevIndex.get(e.from) ?? 0);
        const bParents = moduleEdges
          .filter((e) => e.to === b && prevIndex.has(e.from))
          .map((e) => prevIndex.get(e.from) ?? 0);
        const aAvg =
          aParents.length > 0 ? aParents.reduce((s, v) => s + v, 0) / aParents.length : 999;
        const bAvg =
          bParents.length > 0 ? bParents.reduce((s, v) => s + v, 0) / bParents.length : 999;
        return aAvg - bAvg || a.localeCompare(b);
      });
    }
  }

  // Compute max row width for centering
  let maxRowCount = 1;
  for (const rKey of sortedRankKeys) {
    const count = ranks.get(rKey)?.length ?? 0;
    if (count > maxRowCount) {
      maxRowCount = count;
    }
  }

  const totalContentWidth = maxRowCount * NODE_W + Math.max(0, maxRowCount - 1) * GAP_X;
  const layoutNodes: Record<string, LayoutNode> = {};

  sortedRankKeys.forEach((rKey, rankIdx) => {
    const row = ranks.get(rKey) ?? [];
    const rowWidth = row.length * NODE_W + Math.max(0, row.length - 1) * GAP_X;
    const startX = PADDING + (totalContentWidth - rowWidth) / 2;
    const y = PADDING + rankIdx * (NODE_H + GAP_Y);

    row.forEach((id, orderIdx) => {
      layoutNodes[id] = {
        id,
        x: startX + orderIdx * (NODE_W + GAP_X),
        y,
        width: NODE_W,
        height: NODE_H,
        rank: rankIdx,
        order: orderIdx,
      };
    });
  });

  const cycleBoxes: CycleBox[] = [];
  moduleCycles.forEach((cycle, idx) => {
    const memberNodes = cycle
      .map((id) => layoutNodes[id])
      .filter((n): n is LayoutNode => Boolean(n));
    if (memberNodes.length < 2) {
      return;
    }
    const minX = Math.min(...memberNodes.map((n) => n.x)) - 14;
    const minY = Math.min(...memberNodes.map((n) => n.y)) - 24;
    const maxX = Math.max(...memberNodes.map((n) => n.x + n.width)) + 14;
    const maxY = Math.max(...memberNodes.map((n) => n.y + n.height)) + 14;
    cycleBoxes.push({
      id: `cycle-${idx}`,
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
      memberIds: [...cycle],
    });
  });

  const layoutEdges: LayoutEdge[] = [];
  for (const edge of moduleEdges) {
    const from = layoutNodes[edge.from];
    const to = layoutNodes[edge.to];
    if (!from || !to) {
      continue;
    }
    const { path, labelX, labelY } = computeBezierTD(from, to);
    layoutEdges.push({
      from: edge.from,
      to: edge.to,
      path,
      labelX,
      labelY,
      weight: edge.weight,
      isCycle: edge.isCycle,
      edgeKind: edge.edgeKind,
    });
  }

  const totalWidth = totalContentWidth + PADDING * 2 + 64;
  const totalHeight =
    PADDING * 2 + sortedRankKeys.length * NODE_H + Math.max(0, sortedRankKeys.length - 1) * GAP_Y;

  return {
    width: Math.max(400, totalWidth),
    height: Math.max(260, totalHeight),
    nodes: layoutNodes,
    edges: layoutEdges,
    cycleBoxes,
  };
}

/**
 * Computes a left-to-right 2D layout for the Focus subgraph:
 * `Imported by` (rank < 0) -> Focal file (rank 0) -> `Uses / Imports` (rank > 0).
 */
export function layoutFocusGraph(subgraph: FocusSubgraph): GraphLayoutResult {
  if (subgraph.nodes.length === 0) {
    return { width: 400, height: 240, nodes: {}, edges: [], cycleBoxes: [] };
  }

  const NODE_W = 220;
  const NODE_H = 60;
  const GAP_X = 115;
  const GAP_Y = 26;
  const PADDING = 48;

  const nodeById = new Map(subgraph.nodes.map((n) => [n.id, n]));
  const ranks = new Map<number, string[]>();

  for (const node of subgraph.nodes) {
    const r = subgraph.rankByNode[node.id] ?? 0;
    const list = ranks.get(r) ?? [];
    list.push(node.id);
    ranks.set(r, list);
  }

  const sortedRanks = Array.from(ranks.keys()).sort((a, b) => a - b);
  let maxColCount = 1;
  for (const r of sortedRanks) {
    const col = ranks.get(r) ?? [];
    col.sort((a, b) => a.localeCompare(b));
    if (col.length > maxColCount) {
      maxColCount = col.length;
    }
  }

  const totalContentHeight = maxColCount * NODE_H + Math.max(0, maxColCount - 1) * GAP_Y;
  const layoutNodes: Record<string, LayoutNode> = {};

  sortedRanks.forEach((rKey, colIdx) => {
    const col = ranks.get(rKey) ?? [];
    const colHeight = col.length * NODE_H + Math.max(0, col.length - 1) * GAP_Y;
    const startY = PADDING + (totalContentHeight - colHeight) / 2;
    const x = PADDING + colIdx * (NODE_W + GAP_X);

    col.forEach((id, orderIdx) => {
      layoutNodes[id] = {
        id,
        x,
        y: startY + orderIdx * (NODE_H + GAP_Y),
        width: NODE_W,
        height: NODE_H,
        rank: rKey,
        order: orderIdx,
      };
    });
  });

  const layoutEdges: LayoutEdge[] = [];
  for (const edge of subgraph.edges) {
    const from = layoutNodes[edge.from];
    const to = layoutNodes[edge.to];
    if (!from || !to) {
      continue;
    }
    const fromNode = nodeById.get(edge.from);
    const toNode = nodeById.get(edge.to);
    let edgeKind: 'local' | 'cross' | 'external' = 'local';
    if (fromNode?.layer === 'external' || toNode?.layer === 'external') {
      edgeKind = 'external';
    } else if (fromNode && toNode && fromNode.layer !== toNode.layer) {
      edgeKind = 'cross';
    }

    layoutEdges.push({
      from: edge.from,
      to: edge.to,
      path: computeBezierLR(from, to),
      isCycle: Boolean(edge.isCycle),
      edgeKind,
    });
  }

  const totalWidth =
    PADDING * 2 + sortedRanks.length * NODE_W + Math.max(0, sortedRanks.length - 1) * GAP_X;
  const totalHeight = totalContentHeight + PADDING * 2 + 40;

  return {
    width: Math.max(460, totalWidth),
    height: Math.max(260, totalHeight),
    nodes: layoutNodes,
    edges: layoutEdges,
    cycleBoxes: [],
  };
}
