import type { Task, DepEdge } from '../types';

export interface GroupMovePlan {
  /** 实际应用的统一时间位移（毫秒），可能因外部约束被裁剪 */
  deltaMs: number;
  /** 是否因前驱/后继约束被裁剪 */
  clamped: boolean;
  /** 选中的每个节点的新 deadline（ISO 字符串） */
  deadlines: Map<string, string>;
}

/**
 * 计算多节点拖动的统一时间位移。
 *
 * 规则：
 * - 所有选中节点共享同一个位移 delta（保留节点间相对时间距离与拓扑结构）；
 * - 选中节点 V 的外部前驱 P：ddl(V) + delta ≥ ddl(P) → delta ≥ ddl(P) - ddl(V)，对所有外部前驱取最大下界；
 * - 选中节点 V 的外部后继 S：ddl(V) + delta ≤ ddl(S) → delta ≤ ddl(S) - ddl(V)，对所有外部后继取最小上界；
 * - 请求位移超出 [下界, 上界] 时裁剪到区间边界（松手回落到约束边界）；
 * - 选中节点之间的内部边不参与约束（统一位移后相对关系不变）。
 *
 * @param selectedIds 选中节点 id（anchorId 会自动纳入）
 * @param anchorId    被拖动的节点 id（请求位移由它的新旧 deadline 计算）
 * @param anchorNewDeadline 被拖动节点的目标 deadline（通常为落点格的起始时间）
 */
export function computeGroupShift(
  selectedIds: string[],
  anchorId: string,
  anchorNewDeadline: string,
  tasks: Task[],
  edges: DepEdge[],
): GroupMovePlan | null {
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const anchor = taskMap.get(anchorId);
  if (!anchor) return null;

  const selectedSet = new Set(selectedIds.filter((id) => taskMap.has(id)));
  selectedSet.add(anchorId);

  const anchorMs = new Date(anchor.deadline).getTime();
  const requestedMs = new Date(anchorNewDeadline).getTime();
  if (!Number.isFinite(anchorMs) || !Number.isFinite(requestedMs)) return null;
  const requestedDelta = requestedMs - anchorMs;

  let minDelta = -Infinity;
  let maxDelta = Infinity;

  for (const edge of edges) {
    const sourceSelected = selectedSet.has(edge.source);
    const targetSelected = selectedSet.has(edge.target);
    // 两端都选中（内部边）或都未选中：不产生位移约束
    if (sourceSelected === targetSelected) continue;

    if (sourceSelected) {
      // 外部后继：source 选中、target 未选中 → ddl(source) + delta ≤ ddl(target)
      const source = taskMap.get(edge.source);
      const target = taskMap.get(edge.target);
      if (!source || !target) continue;
      const sourceMs = new Date(source.deadline).getTime();
      const targetMs = new Date(target.deadline).getTime();
      if (!Number.isFinite(sourceMs) || !Number.isFinite(targetMs)) continue;
      maxDelta = Math.min(maxDelta, targetMs - sourceMs);
    } else {
      // 外部前驱：source 未选中、target 选中 → ddl(target) + delta ≥ ddl(source)
      const source = taskMap.get(edge.source);
      const target = taskMap.get(edge.target);
      if (!source || !target) continue;
      const sourceMs = new Date(source.deadline).getTime();
      const targetMs = new Date(target.deadline).getTime();
      if (!Number.isFinite(sourceMs) || !Number.isFinite(targetMs)) continue;
      minDelta = Math.max(minDelta, sourceMs - targetMs);
    }
  }

  const deadlines = new Map<string, string>();

  // 现有数据不满足时间约束（理论上不会出现）：不做位移，避免破坏更多约束
  if (minDelta > maxDelta) {
    for (const id of selectedSet) deadlines.set(id, taskMap.get(id)!.deadline);
    return { deltaMs: 0, clamped: true, deadlines };
  }

  let delta = requestedDelta;
  if (delta < minDelta) delta = minDelta;
  if (delta > maxDelta) delta = maxDelta;
  if (!Number.isFinite(delta)) delta = 0;

  for (const id of selectedSet) {
    const task = taskMap.get(id)!;
    const oldMs = new Date(task.deadline).getTime();
    deadlines.set(
      id,
      delta === 0 || !Number.isFinite(oldMs)
        ? task.deadline
        : new Date(oldMs + delta).toISOString(),
    );
  }

  return { deltaMs: delta, clamped: delta !== requestedDelta, deadlines };
}
