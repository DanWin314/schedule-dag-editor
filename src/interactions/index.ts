import { useGraphStore } from '../store/graphStore';
import { wouldCreateCycle } from '../constraints/dag';
import { computeDeleteReconnect } from '../constraints/deleteReconnect';
import { cascadeSuccessors, validatePredecessorMove } from '../constraints/timeConsistency';
import { layoutGraph } from '../layout/position';
import { computeDepths } from '../layout/depth';
import { flowXToCellIndex, cellIndexToDeadline, midpointDeadline } from '../layout/coordConvert';
import type { Task, DepEdge } from '../types';

export function useCreateInteractions() {
  const store = useGraphStore;

  const createRootAtX = (x: number) => {
    const state = store.getState();
    const layout = layoutGraph(state.tasks, state.edges, state.config);
    const cellIndex = flowXToCellIndex(x, layout.grid);
    const deadline = cellIndexToDeadline(cellIndex, layout.grid);
    const id = state.addTask({ deadline });
    state.setFocus(id);
  };

  // 注：拖出建子节点的语义在需求 §5.2.b 为「创建前驱」（新→父，ddl 更早），
  // 该交互已内联在 EditorCanvas.onConnectEnd，按拖到的格决定 deadline（保证 < 父ddl）。
  // 原 createChildFromNode（后继语义）与需求矛盾，已删除。

  const insertMiddleOnEdge = (edgeId: string) => {
    const state = store.getState();
    const edge = state.edges.find((e) => e.id === edgeId);
    if (!edge) return;
    const source = state.tasks.find((t) => t.id === edge.source);
    const target = state.tasks.find((t) => t.id === edge.target);
    if (!source || !target) return;
    const deadline = midpointDeadline(source.deadline, target.deadline);
    state.removeEdge(edgeId);
    const midId = state.addTask({ deadline });
    state.addEdge(edge.source, midId);
    state.addEdge(midId, edge.target);
    state.setFocus(midId);
  };

  return { createRootAtX, insertMiddleOnEdge };
}

export function useDeleteInteractions() {
  const store = useGraphStore;

  const deleteTaskWithReconnect = (taskId: string) => {
    const state = store.getState();
    const result = computeDeleteReconnect(taskId, state.edges);
    store.getState().removeTask(taskId);
    for (const e of result.edgesToRemove) {
      store.getState().removeEdge(e);
    }
    for (const newEdge of result.edgesToAdd) {
      if (!wouldCreateCycle(store.getState().edges, newEdge.source, newEdge.target)) {
        store.getState().addEdge(newEdge.source, newEdge.target);
      }
    }
  };

  return { deleteTaskWithReconnect };
}

export function useAdjustInteractions() {
  const store = useGraphStore;

  const moveDeadlineWithCascade = (taskId: string, newDeadline: string): { ok: boolean; reason?: string } => {
    const state = store.getState();
    const validation = validatePredecessorMove(taskId, newDeadline, state.tasks, state.edges);
    if (!validation.valid) {
      return { ok: false, reason: `前置任务未完成，无法前移到该时间` };
    }
    // 用 batch 把 deadline 修改与级联抬升合并为单条历史。
    // 若外层已处于 batch 中（如 onNodeDragStop），内层 batch 直接执行 fn，不重复 record。
    store.getState().batch(() => {
      store.getState().moveDeadline(taskId, newDeadline);
      const fresh = store.getState();
      const cascade = cascadeSuccessors(taskId, newDeadline, fresh.tasks, fresh.edges);
      for (const [id, dl] of cascade.updated) {
        if (id !== taskId) {
          store.getState().moveDeadline(id, dl);
        }
      }
    });
    return { ok: true };
  };

  const moveNodeByFlowX = (taskId: string, newX: number): { ok: boolean; reason?: string } => {
    const state = store.getState();
    const layout = layoutGraph(state.tasks, state.edges, state.config);
    const cellIndex = flowXToCellIndex(newX, layout.grid);
    const newDeadline = cellIndexToDeadline(cellIndex, layout.grid);
    return moveDeadlineWithCascade(taskId, newDeadline);
  };

  return { moveDeadlineWithCascade, moveNodeByFlowX };
}

export function getNodeAtDepth(tasks: Task[], depth: number, edges: DepEdge[]): Task[] {
  const depths = computeDepths(tasks, edges);
  return tasks.filter((t) => depths.get(t.id) === depth);
}
