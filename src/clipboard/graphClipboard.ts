import type { Task, DepEdge, TaskStatus } from '../types';
import { hasCycle } from '../constraints/dag';

export const NODES_CLIPBOARD_KIND = 'schedule-dag-editor:nodes';
export const NODES_CLIPBOARD_VERSION = 1;
export const NODES_CLIPBOARD_MIME = 'application/x-schedule-dag-editor-nodes';

const VALID_STATUS: TaskStatus[] = ['todo', 'doing', 'done'];

export interface ClipboardNode {
  content: string;
  type: string;
  status: TaskStatus;
  /** 相对剪切板中最早节点的完成时间偏移（毫秒，≥0） */
  deadlineOffsetMs: number;
  intraLayerOrder?: number;
}

export interface ClipboardEdge {
  /** 指向 payload.nodes 的下标 */
  source: number;
  /** 指向 payload.nodes 的下标 */
  target: number;
}

export interface ClipboardPayload {
  kind: typeof NODES_CLIPBOARD_KIND;
  version: number;
  nodes: ClipboardNode[];
  edges: ClipboardEdge[];
}

/**
 * 复制选中节点为剪切板 payload：
 * - 只保留选中节点（按 tasks 中的顺序）；
 * - 节点间拓扑只保留两端都被选中的边，端点记录为节点下标；
 * - 完成时间转换为相对最早节点的偏移，不携带绝对时间。
 */
export function serializeSelection(
  tasks: Task[],
  edges: DepEdge[],
  selectedIds: string[],
): ClipboardPayload | null {
  const selectedSet = new Set(selectedIds);
  const selectedTasks = tasks.filter((t) => selectedSet.has(t.id));
  if (selectedTasks.length === 0) return null;

  const times = selectedTasks.map((t) => new Date(t.deadline).getTime());
  if (times.some((ms) => !Number.isFinite(ms))) return null;
  const baseMs = Math.min(...times);
  const index = new Map(selectedTasks.map((t, i) => [t.id, i]));

  const nodes: ClipboardNode[] = selectedTasks.map((t, i) => {
    const node: ClipboardNode = {
      content: t.content,
      type: t.type,
      status: t.status,
      deadlineOffsetMs: times[i] - baseMs,
    };
    if (t.intraLayerOrder !== undefined) node.intraLayerOrder = t.intraLayerOrder;
    return node;
  });

  const clipEdges: ClipboardEdge[] = [];
  for (const edge of edges) {
    const source = index.get(edge.source);
    const target = index.get(edge.target);
    if (source !== undefined && target !== undefined && source !== target) {
      clipEdges.push({ source, target });
    }
  }

  return {
    kind: NODES_CLIPBOARD_KIND,
    version: NODES_CLIPBOARD_VERSION,
    nodes,
    edges: clipEdges,
  };
}

/**
 * 解析剪切板文本为节点组 payload。
 * 格式不合法、版本不支持、字段缺失/类型错误、边越界或成环时返回 null。
 */
export function parseClipboardPayload(text: string): ClipboardPayload | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.kind !== NODES_CLIPBOARD_KIND) return null;
  if (obj.version !== NODES_CLIPBOARD_VERSION) return null;
  if (!Array.isArray(obj.nodes) || obj.nodes.length === 0) return null;
  if (!Array.isArray(obj.edges)) return null;

  const nodes: ClipboardNode[] = [];
  for (const item of obj.nodes) {
    if (!item || typeof item !== 'object') return null;
    const n = item as Record<string, unknown>;
    if (typeof n.content !== 'string' || typeof n.type !== 'string') return null;
    if (typeof n.status !== 'string' || !VALID_STATUS.includes(n.status as TaskStatus)) return null;
    if (
      typeof n.deadlineOffsetMs !== 'number' ||
      !Number.isFinite(n.deadlineOffsetMs) ||
      n.deadlineOffsetMs < 0
    ) {
      return null;
    }
    if (
      n.intraLayerOrder !== undefined &&
      (typeof n.intraLayerOrder !== 'number' || !Number.isFinite(n.intraLayerOrder))
    ) {
      return null;
    }
    const node: ClipboardNode = {
      content: n.content,
      type: n.type,
      status: n.status as TaskStatus,
      deadlineOffsetMs: n.deadlineOffsetMs,
    };
    if (n.intraLayerOrder !== undefined) node.intraLayerOrder = n.intraLayerOrder as number;
    nodes.push(node);
  }

  const edges: ClipboardEdge[] = [];
  for (const item of obj.edges) {
    if (!item || typeof item !== 'object') return null;
    const e = item as Record<string, unknown>;
    if (typeof e.source !== 'number' || typeof e.target !== 'number') return null;
    if (!Number.isInteger(e.source) || !Number.isInteger(e.target)) return null;
    if (e.source < 0 || e.source >= nodes.length || e.target < 0 || e.target >= nodes.length) return null;
    if (e.source === e.target) return null;
    edges.push({ source: e.source, target: e.target });
  }

  // 拒绝成环的恶意/损坏数据，保证粘贴后仍是 DAG
  const syntheticTasks = nodes.map((_, i) => ({ id: String(i) }));
  const syntheticEdges: DepEdge[] = edges.map((e, i) => ({
    id: `clip-${i}`,
    source: String(e.source),
    target: String(e.target),
  }));
  if (hasCycle(syntheticTasks, syntheticEdges)) return null;

  return {
    kind: NODES_CLIPBOARD_KIND,
    version: NODES_CLIPBOARD_VERSION,
    nodes,
    edges,
  };
}

/**
 * 以 anchorDeadline 作为剪切板中最早节点的完成时间，计算每个节点的粘贴 deadline。
 * 节点间相对完成时间偏移保持不变。
 */
export function computePasteDeadlines(payload: ClipboardPayload, anchorDeadline: string): string[] {
  const baseMs = new Date(anchorDeadline).getTime();
  if (!Number.isFinite(baseMs)) return [];
  return payload.nodes.map((n) => new Date(baseMs + n.deadlineOffsetMs).toISOString());
}

/**
 * 找出剪切板节点组中唯一的「根」：按内部边计算出度为 0 的节点。
 * 仅当恰好存在一个这样的节点时返回其下标，否则返回 null（0 个不可能，>1 个说明有多个末端）。
 */
export function findUniqueRootIndex(payload: ClipboardPayload): number | null {
  const outDegree = new Array<number>(payload.nodes.length).fill(0);
  for (const edge of payload.edges) {
    if (edge.source >= 0 && edge.source < outDegree.length) outDegree[edge.source]++;
  }
  const roots: number[] = [];
  for (let i = 0; i < outDegree.length; i++) {
    if (outDegree[i] === 0) roots.push(i);
  }
  return roots.length === 1 ? roots[0] : null;
}

export interface SingleRootPastePlan {
  /** 剪切板中唯一出度为 0 的节点下标（依赖链末端） */
  rootIndex: number;
  /** 粘贴时最早节点的 deadline，使 root 节点恰好落在 targetDeadline */
  anchorDeadline: string;
}

/**
 * 「唯一根 → 单个选中节点」特殊粘贴的定位计算：
 * 若剪切板中存在唯一出度为 0 的根，则以 targetDeadline 作为该根的 deadline
 * （即根成为目标节点的前驱，ddl 相等允许），反推整个节点组最早节点的锚点时间。
 * 返回 null 表示不满足特例条件（多个根或目标时间非法）。
 */
export function planSingleRootPaste(
  payload: ClipboardPayload,
  targetDeadline: string,
): SingleRootPastePlan | null {
  const rootIndex = findUniqueRootIndex(payload);
  if (rootIndex === null) return null;
  const targetMs = new Date(targetDeadline).getTime();
  if (!Number.isFinite(targetMs)) return null;
  const rootOffset = payload.nodes[rootIndex].deadlineOffsetMs;
  return {
    rootIndex,
    anchorDeadline: new Date(targetMs - rootOffset).toISOString(),
  };
}
