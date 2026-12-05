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

export function computeDepths(tasks: Task[], edges: DepEdge[]): Map<string, number> {
  const depths = new Map<string, number>();
  const { predecessors } = buildAdjacencyMaps(tasks, edges);

  const visiting = new Set<string>();
  const memo = new Map<string, number>();

  function depthOf(id: string): number {
    if (memo.has(id)) return memo.get(id)!;
    if (visiting.has(id)) {
      return 0;
    }
    visiting.add(id);
    const preds = predecessors.get(id) ?? [];
    let maxPredDepth = -1;
    for (const p of preds) {
      const pd = depthOf(p);
      if (pd > maxPredDepth) maxPredDepth = pd;
    }
    const result = maxPredDepth + 1;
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
