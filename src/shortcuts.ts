import { useGraphStore } from './store/graphStore';
import { computeDeleteReconnect } from './constraints/deleteReconnect';
import { wouldCreateCycle } from './constraints/dag';
import { midpointDeadline, flowXToCellIndex, cellIndexToDeadline } from './layout/coordConvert';
import { layoutGraph } from './layout/position';
import { getReactFlowInstance, clearReactFlowSelection } from './reactFlowInstance';
import {
  serializeSelection,
  parseClipboardPayload,
  computePasteDeadlines,
  planSingleRootPaste,
  NODES_CLIPBOARD_MIME,
} from './clipboard/graphClipboard';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;
}

/** 选中指定节点并清空边选中态（React Flow controlled local state 通过 setNodes/setEdges 更新） */
function selectNodes(ids: string[]): void {
  const rf = getReactFlowInstance();
  if (!rf) return;
  const idSet = new Set(ids);
  rf.setNodes((nds) => nds.map((n) => ({ ...n, selected: idSet.has(n.id) })));
  rf.setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
}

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

    // Ctrl/Cmd/Alt 组合键交还给浏览器（如 Ctrl+C/V 的 copy/paste 事件、Ctrl+± 缩放等），
    // 避免下面的单键逻辑 (C 插入中点、D 切换删除模式) 误触发
    if (e.ctrlKey || e.metaKey || e.altKey) {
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

  // 记录鼠标最后位置：Ctrl+V 时以鼠标所在时间格作为粘贴组最早节点的 deadline，
  // 鼠标不在画布内时回落到画布中心所在时间格。
  let lastPointer: { x: number; y: number } | null = null;
  function onPointerMove(e: MouseEvent) {
    lastPointer = { x: e.clientX, y: e.clientY };
  }

  // Ctrl+C：复制选中节点（无选中时回落到 focusId 单节点）的拓扑 + 相对完成时间到剪切板
  function copyHandler(e: ClipboardEvent) {
    if (isEditableTarget(e.target)) return;
    const rf = getReactFlowInstance();
    if (!rf) return;
    const selectedIds = rf.getNodes().filter((n) => n.selected).map((n) => n.id);
    if (selectedIds.length === 0) {
      const focusId = useGraphStore.getState().focusId;
      if (focusId) selectedIds.push(focusId);
    }
    if (selectedIds.length === 0) return;
    const state = useGraphStore.getState();
    const payload = serializeSelection(state.tasks, state.edges, selectedIds);
    if (!payload || !e.clipboardData) return;
    e.preventDefault();
    const json = JSON.stringify(payload);
    e.clipboardData.setData('text/plain', json);
    e.clipboardData.setData(NODES_CLIPBOARD_MIME, json);
  }

  // Ctrl+V：解析剪切板中的节点组 payload，按鼠标所在时间格为锚点粘贴（保持相对时间与拓扑）
  function pasteHandler(e: ClipboardEvent) {
    if (isEditableTarget(e.target)) return;
    const cd = e.clipboardData;
    if (!cd) return;
    const text = cd.getData(NODES_CLIPBOARD_MIME) || cd.getData('text/plain');
    if (!text) return;
    const payload = parseClipboardPayload(text);
    if (!payload) return;
    const rf = getReactFlowInstance();
    if (!rf) return;
    e.preventDefault();

    const state = useGraphStore.getState();
    let anchorDeadline: string | null = null;
    let attachRoot: { rootIndex: number; targetId: string } | null = null;

    // 特例：剪切板节点组只有唯一根（内部出度为 0），且画布恰好只选中一个节点时，
    // 将根作为选中节点的前驱粘贴：根落在选中节点 deadline（ddl 相等允许），
    // 整组按相对时间偏移前推到根，忽略鼠标位置。
    const selectedNodeIds = rf.getNodes().filter((n) => n.selected).map((n) => n.id);
    if (selectedNodeIds.length === 1) {
      const targetId = selectedNodeIds[0];
      const targetTask = state.tasks.find((t) => t.id === targetId);
      if (targetTask) {
        const plan = planSingleRootPaste(payload, targetTask.deadline);
        if (plan) {
          anchorDeadline = plan.anchorDeadline;
          attachRoot = { rootIndex: plan.rootIndex, targetId };
        }
      }
    }

    // 普通粘贴：以鼠标所在时间格（不在画布内则画布中心）作为最早节点的 deadline
    if (anchorDeadline === null) {
      const layout = layoutGraph(state.tasks, state.edges, state.config);
      const wrapper = document.querySelector<HTMLElement>('.editor-wrapper');
      let anchorFlowX: number;
      if (wrapper) {
        const rect = wrapper.getBoundingClientRect();
        let point = lastPointer;
        if (
          !point ||
          point.x < rect.left ||
          point.x > rect.right ||
          point.y < rect.top ||
          point.y > rect.bottom
        ) {
          point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        }
        anchorFlowX = rf.screenToFlowPosition(point).x;
      } else {
        anchorFlowX = rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }).x;
      }
      const cellIndex = flowXToCellIndex(anchorFlowX, layout.grid);
      anchorDeadline = cellIndexToDeadline(cellIndex, layout.grid);
    }
    const deadlines = computePasteDeadlines(payload, anchorDeadline);
    if (deadlines.length !== payload.nodes.length) return;

    const newIds: string[] = [];
    useGraphStore.getState().batch(() => {
      const st = useGraphStore.getState();
      st.clearDangling();
      st.setEditing(null);
      for (let i = 0; i < payload.nodes.length; i++) {
        const n = payload.nodes[i];
        const id = useGraphStore.getState().addTask({
          content: n.content,
          type: n.type,
          status: n.status,
          deadline: deadlines[i],
          intraLayerOrder: n.intraLayerOrder,
        });
        newIds.push(id);
      }
      const cur = useGraphStore.getState();
      for (const edge of payload.edges) {
        cur.addEdge(newIds[edge.source], newIds[edge.target]);
      }
      if (attachRoot) {
        const rootId = newIds[attachRoot.rootIndex];
        if (rootId && !wouldCreateCycle(useGraphStore.getState().edges, rootId, attachRoot.targetId)) {
          useGraphStore.getState().addEdge(rootId, attachRoot.targetId);
        }
      }
      cur.setFocus(newIds[0] ?? null);
    });

    // 等 store 变更同步到 React Flow 的 rfNodes 后再设置选中态（双 rAF 稳妥）
    requestAnimationFrame(() => requestAnimationFrame(() => selectNodes(newIds)));
  }

  window.addEventListener('keydown', handler);
  window.addEventListener('mousemove', onPointerMove);
  window.addEventListener('copy', copyHandler);
  window.addEventListener('paste', pasteHandler);
  return () => {
    window.removeEventListener('keydown', handler);
    window.removeEventListener('mousemove', onPointerMove);
    window.removeEventListener('copy', copyHandler);
    window.removeEventListener('paste', pasteHandler);
  };
}
