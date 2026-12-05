import { useGraphStore } from './store/graphStore';
import { computeDeleteReconnect } from './constraints/deleteReconnect';
import { wouldCreateCycle } from './constraints/dag';
import { midpointDeadline } from './layout/coordConvert';
import { getReactFlowInstance, clearReactFlowSelection } from './reactFlowInstance';

export function setupShortcuts(): () => void {
  function handler(e: KeyboardEvent) {
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
      return;
    }

    const store = useGraphStore.getState();

    if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
      e.preventDefault();
      store.undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
      e.preventDefault();
      store.redo();
      return;
    }

    // C：选中边时，插入中点节点（与双击边等价）
    if (e.key === 'c' || e.key === 'C') {
      const rf = getReactFlowInstance();
      const selectedEdge = rf?.getEdges().find((ed) => ed.selected);
      if (selectedEdge) {
        e.preventDefault();
        const state = useGraphStore.getState();
        state.clearDangling();
        state.setFocus(null);
        state.batch(() => {
          const s = useGraphStore.getState();
          const edgeData = s.edges.find((e2) => e2.id === selectedEdge.id);
          if (!edgeData) return;
          const source = s.tasks.find((t) => t.id === edgeData.source);
          const target = s.tasks.find((t) => t.id === edgeData.target);
          if (!source || !target) return;
          const deadline = midpointDeadline(source.deadline, target.deadline);
          s.removeEdge(edgeData.id);
          const midId = s.addTask({ deadline });
          useGraphStore.getState().addEdge(edgeData.source, midId);
          useGraphStore.getState().addEdge(midId, edgeData.target);
          useGraphStore.getState().setFocus(midId);
          useGraphStore.getState().setEditing(midId);
        });
        clearReactFlowSelection();
      }
      return;
    }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      const rf = getReactFlowInstance();
      // 选中态完全由 React Flow 内部管理（applyNodeChanges/applyEdgeChanges 写入 local state）
      const selectedNodes = rf ? rf.getNodes().filter((n) => n.selected) : [];
      const selectedEdges = rf ? rf.getEdges().filter((ed) => ed.selected) : [];
      const focusId = useGraphStore.getState().focusId;

      // 优先级：多选（多节点/多边/节点+边）> 单选边 > 单节点（走 focusId 边重组）
      const isMultiDelete = selectedNodes.length >= 2
        || selectedEdges.length >= 2
        || (selectedNodes.length >= 1 && selectedEdges.length >= 1);
      const isSingleEdgeSelect = selectedEdges.length === 1 && selectedNodes.length === 0;
      // 单节点选中：React Flow 选中 1 节点（onNodeClick 也设了 focusId=该节点）
      const isSingleNodeSelect = selectedNodes.length === 1 && selectedEdges.length === 0;

      if (isMultiDelete) {
        e.preventDefault();
        const state = useGraphStore.getState();
        state.clearDangling();
        state.batch(() => {
          const cur = useGraphStore.getState();
          // 1. 删多选边
          for (const edgeId of selectedEdges.map((ed) => ed.id)) {
            cur.removeEdge(edgeId);
          }
          // 2. 删多选节点 + 级联删所连所有边（removeTask 内部不删边，需手动删）
          const nodeIds = selectedNodes.map((n) => n.id);
          for (const nodeId of nodeIds) {
            const connectedEdges = cur.edges.filter((e2) => e2.source === nodeId || e2.target === nodeId);
            for (const e2 of connectedEdges) {
              cur.removeEdge(e2.id);
            }
            cur.removeTask(nodeId);
          }
        });
        state.setFocus(null);
        clearReactFlowSelection();
        return;
      }

      if (isSingleEdgeSelect) {
        e.preventDefault();
        const edgeId = selectedEdges[0].id;
        useGraphStore.getState().removeEdge(edgeId);
        useGraphStore.getState().clearDangling();
        useGraphStore.getState().setFocus(null);
        clearReactFlowSelection();
        return;
      }

      // 单节点选中 或 focusId 节点：走 computeDeleteReconnect 边重组
      const targetNodeId = isSingleNodeSelect ? selectedNodes[0].id : focusId;
      if (targetNodeId) {
        e.preventDefault();
        const state = useGraphStore.getState();
        const result = computeDeleteReconnect(targetNodeId, state.edges);
        state.batch(() => {
          const cur = useGraphStore.getState();
          cur.removeTask(targetNodeId);
          for (const edgeId of result.edgesToRemove) {
            cur.removeEdge(edgeId);
          }
          for (const newEdge of result.edgesToAdd) {
            if (!wouldCreateCycle(useGraphStore.getState().edges, newEdge.source, newEdge.target)) {
              useGraphStore.getState().addEdge(newEdge.source, newEdge.target);
            }
          }
        });
        if (!result.autoReconnected && (result.danglingPredecessors.length > 0 || result.danglingSuccessors.length > 0)) {
          useGraphStore.getState().setDangling([...result.danglingPredecessors, ...result.danglingSuccessors]);
        } else {
          useGraphStore.getState().clearDangling();
        }
        useGraphStore.getState().setFocus(null);
        clearReactFlowSelection();
      }
      return;
    }

    // D：切换删除模式
    if (e.key === 'd' || e.key === 'D') {
      e.preventDefault();
      store.toggleDeleteMode();
      return;
    }
  }

  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}
