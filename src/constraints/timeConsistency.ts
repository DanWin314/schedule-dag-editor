import type { Task, DepEdge } from '../types';
import { buildAdjacencyMaps } from '../layout/depth';

export interface CascadeResult {
  updated: Map<string, string>;
  violated: string[];
}

export function cascadeSuccessors(
  taskId: string,
  newDeadline: string,
  tasks: Task[],
  edges: DepEdge[],
): CascadeResult {
  const { successors, predecessors } = buildAdjacencyMaps(tasks, edges);
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const updated = new Map<string, string>();
  updated.set(taskId, newDeadline);

  // 用优先队列（按当前 deadline 升序）保证汇聚点的所有前驱先被处理到最终值，
  // 这样汇聚点一次计算即可拿到正确的 maxPredDeadline，避免漏抬。
  // 退化用普通队列 + 重入：节点只在 deadline 真正增大时才重入后继，
  // 天然幂等且能处理多前驱汇聚的反复抬升（需求 §3.4-2）。
  const queue: string[] = [...(successors.get(taskId) ?? [])];
  // 多前驱汇聚时同一节点可能多次入队，用 guard 防御性兜底（DAG 下有限步收敛）。
  let guard = tasks.length * 8 + 8;
  while (queue.length > 0 && guard > 0) {
    guard--;
    const cur = queue.shift()!;
    const task = taskMap.get(cur);
    if (!task) continue;

    const preds = predecessors.get(cur) ?? [];
    let maxPredDeadline = -Infinity;
    for (const p of preds) {
      const pd = updated.get(p) ?? taskMap.get(p)?.deadline;
      if (pd) {
        const t = new Date(pd).getTime();
        if (t > maxPredDeadline) maxPredDeadline = t;
      }
    }
    if (maxPredDeadline === -Infinity) continue;

    const newDlMs = maxPredDeadline;
    const currentDlMs = new Date(updated.get(cur) ?? task.deadline).getTime();
    if (newDlMs > currentDlMs) {
      updated.set(cur, new Date(newDlMs).toISOString());
      queue.push(...(successors.get(cur) ?? []));
    }
  }

  return { updated, violated: [] };
}

export function validatePredecessorMove(
  taskId: string,
  newDeadline: string,
  tasks: Task[],
  edges: DepEdge[],
): { valid: boolean; violatingPredecessors: string[] } {
  const { predecessors } = buildAdjacencyMaps(tasks, edges);
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const newTime = new Date(newDeadline).getTime();
  const violating: string[] = [];

  for (const predId of predecessors.get(taskId) ?? []) {
    const pred = taskMap.get(predId);
    if (!pred) continue;
    if (new Date(pred.deadline).getTime() > newTime) {
      violating.push(predId);
    }
  }

  return { valid: violating.length === 0, violatingPredecessors: violating };
}
