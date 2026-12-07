import type { Task, DepEdge } from '../types';

export function buildAdjacencyMaps(tasks: Task[], edges: DepEdge[]) {
  const predecessors = new Map<string, string[]>();
  const successors = new Map<string, string[]>();

  for (const t of tasks) {
    predecessors.set(t.id, []);
    successors.set(t.id, []);
  }
  for (const e of edges) {
    predecessors.get(e.target)?.push(e.source);
    successors.get(e.source)?.push(e.target);
  }
  return { predecessors, successors };
}

/**
 * 计算每个节点的 depth（分层序号）。
 *
 * 语义：depth = 到汇点（无后继节点）的最长路径长度。叶子节点 depth=0，
 * 前驱节点 depth = max(后继 depth) + 1。
 *
 * 与「最长前驱路径」（根=0，后继递增）相反。这样让有共同后继的节点尽量同列，
 * 例如 a→b→c, d→c：c=0(叶子), b=1, d=1, a=2 → b 和 d 同列。
 *
 * X 排布按 depth 降序（depth 大=前驱方向在左，depth 小=后继方向在右），
 * 保持「前驱在左、后继在右」的视觉方向不变。
 *
 * 环不影响计算（visiting 防死循环，遇环返回 0）。
 */
export function computeDepths(tasks: Task[], edges: DepEdge[]): Map<string, number> {
  const depths = new Map<string, number>();
  const { successors } = buildAdjacencyMaps(tasks, edges);

  const visiting = new Set<string>();
  const memo = new Map<string, number>();

  function depthOf(id: string): number {
    if (memo.has(id)) return memo.get(id)!;
    if (visiting.has(id)) {
      return 0;
    }
    visiting.add(id);
    const succs = successors.get(id) ?? [];
    let maxSuccDepth = -1;
    for (const s of succs) {
      const sd = depthOf(s);
      if (sd > maxSuccDepth) maxSuccDepth = sd;
    }
    const result = maxSuccDepth + 1;
    visiting.delete(id);
    memo.set(id, result);
    return result;
  }

  for (const t of tasks) {
    depths.set(t.id, depthOf(t.id));
  }
  return depths;
}

export function getSuccessorClosure(id: string, tasks: Task[], edges: DepEdge[]): Set<string> {
  const { successors } = buildAdjacencyMaps(tasks, edges);
  const result = new Set<string>();
  const queue = [...(successors.get(id) ?? [])];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (result.has(cur)) continue;
    result.add(cur);
    queue.push(...(successors.get(cur) ?? []));
  }
  return result;
}

export function getPredecessorClosure(id: string, tasks: Task[], edges: DepEdge[]): Set<string> {
  const { predecessors } = buildAdjacencyMaps(tasks, edges);
  const result = new Set<string>();
  const queue = [...(predecessors.get(id) ?? [])];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (result.has(cur)) continue;
    result.add(cur);
    queue.push(...(predecessors.get(cur) ?? []));
  }
  return result;
}

export function getInDegree(id: string, edges: DepEdge[]): number {
  return edges.filter((e) => e.target === id).length;
}

export function getOutDegree(id: string, edges: DepEdge[]): number {
  return edges.filter((e) => e.source === id).length;
}
