import { useMemo, useCallback, useRef, useEffect, useState } from 'react';
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  MarkerType,
  ConnectionMode,
  SelectionMode,
  useReactFlow,
  applyNodeChanges,
  applyEdgeChanges,
  type Node,
  type Edge,
  type Connection,
  type NodeMouseHandler,
  type EdgeMouseHandler,
  type NodeChange,
  type EdgeChange,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useGraphStore } from '../../store/graphStore';
import { layoutGraph } from '../../layout/position';
import { computeColors } from '../../coloring/modes';
import {
  formatDeadlineForDisplay,
  getGranularityStart,
  deadlineToCellIndex,
} from '../../time/granularity';
import { TaskNode, type TaskNodeData } from '../nodes/TaskNode';
import { DepEdge } from '../edges/DepEdge';
import { TimeAxis } from '../background/TimeAxis';
import { NodeCreatePreview } from '../nodes/NodeCreatePreview';
import { flowXToCellIndex, cellIndexToDeadline, midpointDeadline } from '../../layout/coordConvert';
import { wouldCreateCycle } from '../../constraints/dag';
import { computeDeleteReconnect } from '../../constraints/deleteReconnect';
import { useAdjustInteractions } from '../../interactions';
import { computeGroupShift } from '../../interactions/groupMove';
import type { DepEdge as DepEdgeType } from '../../types';
import { setReactFlowInstance } from '../../reactFlowInstance';

const nodeTypes = { task: TaskNode };
const edgeTypes = { dep: DepEdge };

export function EditorCanvas() {
  const tasks = useGraphStore((s) => s.tasks);
  const edges = useGraphStore((s) => s.edges);
  const config = useGraphStore((s) => s.config);
  const focusId = useGraphStore((s) => s.focusId);
  const deleteMode = useGraphStore((s) => s.deleteMode);
  const danglingNodeIds = useGraphStore((s) => s.danglingNodeIds);
  const editingNodeId = useGraphStore((s) => s.editingNodeId);

  const addTask = useGraphStore((s) => s.addTask);
  const addEdge = useGraphStore((s) => s.addEdge);
  const removeEdge = useGraphStore((s) => s.removeEdge);
  const setFocus = useGraphStore((s) => s.setFocus);

  const { moveDeadlineWithCascade } = useAdjustInteractions();

  const pendingConnection = useRef<{ nodeId: string; handleType: 'source' | 'target' } | null>(null);
  // 区分「拖到已有节点（onConnect 已处理）」与「拖到空白（需创建新节点）」。
  // onConnect 在成功连接到 handle 时触发，拖到空白不触发，故用 ref 标记。
  const connectedRef = useRef(false);
  // Shift 按下状态（用于 onNodesChange/onEdgesChange 拦截框选 deselect，实现 Shift+框选追加）
  const shiftHeldRef = useRef(false);
  // 框选开始前的已选节点/边 id 集合（onSelectionStart 记录，onNodesChange/onEdgesChange 据此区分：
  //   框选前已选节点被 deselect → 保留（追加模式，框外已选节点不清空）
  //   框选期间刚 select 又 deselect（框移开）→ 正常 deselect）
  const selectionStartSelectedNodeIds = useRef<Set<string>>(new Set());
  const selectionStartSelectedEdgeIds = useRef<Set<string>>(new Set());
  const reactFlow = useReactFlow();
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Shift') shiftHeldRef.current = true;
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === 'Shift') shiftHeldRef.current = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // 注入 reactFlow 实例到 singleton，供 shortcuts.ts（在 provider 内但不在组件内）访问
  useEffect(() => {
    setReactFlowInstance(reactFlow);
    return () => setReactFlowInstance(null);
  }, [reactFlow]);

  // Shift+滚轮 = 横向滑动（滚轮默认=缩放，React Flow 内部处理；Shift 时接管做横向 pan）。
  // 用 non-passive 监听以便 preventDefault 阻止 React Flow 的缩放/默认滚动。
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => {
      if (!e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      // deltaY>0（向下滚）= viewport 右移 = 看右边内容；deltaX 兼容触控板水平滚
      const dx = e.deltaY !== 0 ? e.deltaY : e.deltaX;
      const vp = reactFlow.getViewport();
      reactFlow.setViewport({ x: vp.x + dx, y: vp.y, zoom: vp.zoom });
    };
    el.addEventListener('wheel', handler, { passive: false });
    return () => el.removeEventListener('wheel', handler);
  }, [reactFlow]);
  // - Shift+1：适应全部
  // - Shift+2：适应选中（focusId 节点）
  // - Ctrl/Cmd+0：重置 100% 缩放
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return;
      // Shift+1：适应全部
      if (e.shiftKey && (e.key === '1' || e.code === 'Digit1')) {
        e.preventDefault();
        reactFlow.fitView({ padding: 0.2 });
        return;
      }
      // Shift+2：适应选中（focusId 节点）
      if (e.shiftKey && (e.key === '2' || e.code === 'Digit2')) {
        e.preventDefault();
        const fid = useGraphStore.getState().focusId;
        if (fid) {
          const node = reactFlow.getNode(fid);
          if (node) {
            reactFlow.fitView({ nodes: [{ id: fid }], padding: 0.4 });
            return;
          }
        }
        reactFlow.fitView({ padding: 0.2 });
        return;
      }
      // Ctrl/Cmd+0：重置 100%
      if ((e.ctrlKey || e.metaKey) && (e.key === '0' || e.code === 'Digit0')) {
        e.preventDefault();
        const vp = reactFlow.getViewport();
        reactFlow.setViewport({ x: vp.x, y: vp.y, zoom: 1 });
        return;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [reactFlow]);

  const layout = useMemo(() => layoutGraph(tasks, edges, config), [tasks, edges, config]);
  const coloring = useMemo(
    () => computeColors(tasks, edges, config.colorMode, focusId),
    [tasks, edges, config.colorMode, focusId],
  );

  // 派生节点/边（不含 selected 字段，由 React Flow 内部管理 + applyNodeChanges 应用）
  const derivedNodes: Node<TaskNodeData>[] = useMemo(() => {
    return tasks.map((task) => {
      const pos = layout.positions.get(task.id) ?? { x: 0, y: 0 };
      const classes = coloring.classes.get(task.id) ?? [];
      const displayDeadline = formatDeadlineForDisplay(task.deadline, config.granularity);
      const isEditing = task.id === editingNodeId;
      return {
        id: task.id,
        type: 'task',
        position: pos,
        data: {
          task,
          colorClasses: classes,
          displayDeadline,
          isFocus: task.id === focusId,
          deleteMode,
          isDangling: danglingNodeIds.includes(task.id),
          isEditing,
          onCommitEdit: isEditing
            ? (content: string) => {
                useGraphStore.getState().updateTask(task.id, { content });
                useGraphStore.getState().setEditing(null);
              }
            : undefined,
          onCancelEdit: isEditing
            ? () => {
                useGraphStore.getState().setEditing(null);
              }
            : undefined,
          onCreatePredecessor: () => {
            // 单击左 handle 创建同 ddl 前驱（约束 ddl(前驱) ≤ ddl(后继)，相等允许）
            const st = useGraphStore.getState();
            st.clearDangling();
            st.batch(() => {
              const s = useGraphStore.getState();
              const newId = s.addTask({ deadline: task.deadline });
              useGraphStore.getState().addEdge(newId, task.id); // 新→父：新节点是父的前驱
              useGraphStore.getState().setFocus(newId);
              useGraphStore.getState().setEditing(newId);
            });
          },
          onCycleStatus: () => {
            // 单击状态点循环切换：todo → doing → done → todo
            const st = useGraphStore.getState();
            const next = task.status === 'todo' ? 'doing'
              : task.status === 'doing' ? 'done'
              : 'todo';
            st.setTaskStatus(task.id, next);
          },
        },
      };
    });
  }, [tasks, layout, coloring, config.granularity, focusId, deleteMode, danglingNodeIds, editingNodeId]);

  const derivedEdges: Edge[] = useMemo(() => {
    return edges.map((e: DepEdgeType) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      type: 'dep',
      markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
    }));
  }, [edges]);

  // rfNodes/rfEdges 为 local state，由 React Flow 通过 onNodesChange/onEdgesChange + applyNodeChanges 维护。
  // selected 字段完全由 React Flow 拥有（框选/Shift+点击/单选都通过 applyNodeChanges 写入 local state）。
  // store 变化时同步 derivedNodes/derivedEdges → rfNodes/rfEdges，保留 selected 字段（避免重置选中态）。
  const [rfNodes, setRfNodes] = useState<Node<TaskNodeData>[]>(derivedNodes);
  const [rfEdges, setRfEdges] = useState<Edge[]>(derivedEdges);

  useEffect(() => {
    setRfNodes((prev) => {
      const prevById = new Map(prev.map((n) => [n.id, n]));
      return derivedNodes.map((n) => {
        const old = prevById.get(n.id);
        return old ? { ...n, selected: old.selected } : n;
      });
    });
  }, [derivedNodes]);

  useEffect(() => {
    setRfEdges((prev) => {
      const prevById = new Map(prev.map((e) => [e.id, e]));
      return derivedEdges.map((e) => {
        const old = prevById.get(e.id);
        return old ? { ...e, selected: old.selected } : e;
      });
    });
  }, [derivedEdges]);

  const onConnect = useCallback((conn: Connection) => {
    if (!conn.source || !conn.target) return;
    if (conn.source === conn.target) return;
    if (wouldCreateCycle(edges, conn.source, conn.target)) return;
    connectedRef.current = true;
    // 右 handle（source）→ 左 handle（target）：conn.source=A 是前驱，conn.target=B 是后继，addEdge(A, B)。
    // 加边后确保 ddl(B) ≥ ddl(A)：若 A.ddl > B.ddl，级联抬升 B 及其后继到 A.ddl。
    const state = useGraphStore.getState();
    const a = state.tasks.find((t) => t.id === conn.source);
    const b = state.tasks.find((t) => t.id === conn.target);
    if (!a || !b) return;
    state.batch(() => {
      useGraphStore.getState().addEdge(conn.source!, conn.target!);
      const aDdl = new Date(a.deadline).getTime();
      const bDdl = new Date(b.deadline).getTime();
      if (aDdl > bDdl) {
        // 抬升 B 到 A ddl，moveDeadlineWithCascade 内部 validate（加边后 A 是 B 前驱，A.ddl ≤ newDeadline=A.ddl 通过）+ cascade + batch
        moveDeadlineWithCascade(conn.target!, a.deadline);
      }
    });
  }, [edges, addEdge, moveDeadlineWithCascade]);

  const onConnectStart = useCallback((_: unknown, params: { nodeId: string | null; handleType: string | null }) => {
    connectedRef.current = false;
    if (params.nodeId && (params.handleType === 'source' || params.handleType === 'target')) {
      pendingConnection.current = { nodeId: params.nodeId, handleType: params.handleType };
    }
  }, []);

  const onConnectEnd = useCallback((event: MouseEvent | TouchEvent) => {
    const pending = pendingConnection.current;
    pendingConnection.current = null;
    const wasConnected = connectedRef.current;
    connectedRef.current = false;
    if (!pending) return;
    // 已连到已有节点：onConnect 已加边，此处不重复创建。
    if (wasConnected) return;

    const state = useGraphStore.getState();
    state.clearDangling();
    const source = state.tasks.find((t) => t.id === pending.nodeId);
    if (!source) return;

    const clientPos = 'touches' in event
      ? (() => {
          const t = event.touches[0] ?? event.changedTouches[0];
          return t ? { x: t.clientX, y: t.clientY } : null;
        })()
      : { x: event.clientX, y: event.clientY };
    if (!clientPos) return;
    const flowPos = reactFlow.screenToFlowPosition(clientPos);
    const cellIndex = flowXToCellIndex(flowPos.x, layout.grid);
    const cellDeadline = cellIndexToDeadline(cellIndex, layout.grid);
    const sourceTime = new Date(source.deadline).getTime();

    // 根据 handleType 区分前驱/后继创建（对称语义）：
    // - 左 handle（target）拖空白：创建前驱（新→父，新在左，ddl 更早）
    // - 右 handle（source）拖空白：创建后继（父→新，新在右，ddl 更晚）
    const isPredecessor = pending.handleType === 'target';
    let deadline: string;
    if (isPredecessor) {
      // 前驱：约束 ddl(新) ≤ ddl(父)
      //   拖到格 ddl < 父ddl → 用拖到的格 ddl
      //   拖到格 ddl >= 父ddl → 落父同格起始时间（允许 == 父ddl）
      deadline = new Date(cellDeadline).getTime() < sourceTime
        ? cellDeadline
        : getGranularityStart(new Date(source.deadline), state.config.granularity).toISOString();
    } else {
      // 后继：约束 ddl(父) ≤ ddl(新)
      //   拖到格 ddl > 父ddl → 用拖到的格 ddl
      //   拖到格 ddl <= 父ddl（父同格或父左侧格）→ 落父同格起始时间（允许 == 父ddl）
      deadline = new Date(cellDeadline).getTime() > sourceTime
        ? cellDeadline
        : getGranularityStart(new Date(source.deadline), state.config.granularity).toISOString();
    }

    state.batch(() => {
      const s = useGraphStore.getState();
      const newId = s.addTask({ deadline });
      if (isPredecessor) {
        useGraphStore.getState().addEdge(newId, pending.nodeId); // 新→父：新节点是父的前驱
      } else {
        useGraphStore.getState().addEdge(pending.nodeId, newId); // 父→新：新节点是父的后继
      }
      useGraphStore.getState().setFocus(newId);
      useGraphStore.getState().setEditing(newId);
    });
  }, [reactFlow, layout.grid]);

  const onPaneClick = useCallback((event: { clientX: number; clientY: number }) => {
    useGraphStore.getState().clearDangling();
    useGraphStore.getState().setEditing(null);
    // 点空白：若有任何视觉选中（React Flow 内部 selected），先取消，不创建节点。
    // React Flow 在 onPaneClick 之后会调 resetSelectedElements 清选中态，这里只判断是否要拦截创建。
    const hasVisualSelection =
      reactFlow.getNodes().some((n) => n.selected) ||
      reactFlow.getEdges().some((e) => e.selected);
    if (hasVisualSelection) {
      useGraphStore.getState().setFocus(null);
      return;
    }
    // 无视觉选中：清 focusId（若有），创建新节点
    useGraphStore.getState().setFocus(null);
    if (deleteMode) {
      return;
    }
    const flowPos = reactFlow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const cellIndex = flowXToCellIndex(flowPos.x, layout.grid);
    const deadline = cellIndexToDeadline(cellIndex, layout.grid);
    const id = addTask({ deadline });
    setFocus(id);
    useGraphStore.getState().setEditing(id);
  }, [deleteMode, reactFlow, layout.grid, addTask, setFocus]);

  const onNodeClick: NodeMouseHandler = useCallback((event, node) => {
    // Shift/Ctrl/Cmd+点击走 React Flow 多选路径，不在此处理
    if (event.shiftKey || event.metaKey || event.ctrlKey) return;
    if (deleteMode) {
      const state = useGraphStore.getState();
      const result = computeDeleteReconnect(node.id, state.edges);
      state.batch(() => {
        const s = useGraphStore.getState();
        s.removeTask(node.id);
        for (const e of result.edgesToRemove) {
          s.removeEdge(e);
        }
        for (const newEdge of result.edgesToAdd) {
          if (!wouldCreateCycle(useGraphStore.getState().edges, newEdge.source, newEdge.target)) {
            useGraphStore.getState().addEdge(newEdge.source, newEdge.target);
          }
        }
      });
      // 多入多出断开时高亮 dangling 端点（需求 §5.3），下次交互清除
      if (!result.autoReconnected && (result.danglingPredecessors.length > 0 || result.danglingSuccessors.length > 0)) {
        useGraphStore.getState().setDangling([...result.danglingPredecessors, ...result.danglingSuccessors]);
      } else {
        useGraphStore.getState().clearDangling();
      }
    } else {
      // 非删模式单选节点：设 focusId 供 InfoPanel/Delete 单节点分支使用。
      // 选中态由 React Flow 内部处理（onNodesChange + applyNodeChanges），不在此操作。
      useGraphStore.getState().clearDangling();
      useGraphStore.getState().setEditing(null);
      setFocus(node.id);
    }
  }, [deleteMode, setFocus]);

  // 双击节点进入内联编辑（非删除模式）
  const onNodeDoubleClick: NodeMouseHandler = useCallback((_, node) => {
    if (deleteMode) return;
    useGraphStore.getState().clearDangling();
    useGraphStore.getState().setFocus(node.id);
    useGraphStore.getState().setEditing(node.id);
  }, [deleteMode]);

  // onNodesChange/onEdgesChange：应用 applyNodeChanges/applyEdgeChanges 维护 rfNodes/rfEdges local state。
  // selected 字段完全由 React Flow 拥有（框选/Shift+点击/单选都通过 applyNodeChanges 写入）。
  // position changes 由 applyNodeChanges 临时应用（拖动期间渲染），松手后 onNodeDragStop 改 store → layout 重算。
  //
  // Shift+框选追加：React Flow 内置 commitUserSelectionRect 用 getSelectionChanges 完全替换选中集
  // （deselect 框外 + select 框内），不支持追加。此处拦截：Shift 按下时对「框选开始前已选的节点/边」
  // 的 deselect 丢弃（保留追加），其他 deselect（框内→框外，框移开）正常应用。
  // Shift+单选节点/边走 React Flow multiSelectionActive 追加分支，只产生 select changes，不受影响。
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    let applied = changes;
    if (shiftHeldRef.current) {
      const preserved = selectionStartSelectedNodeIds.current;
      applied = changes.filter((c) => {
        if (c.type === 'select' && c.selected === false) {
          // 框选前已选的节点 deselect → 丢弃（保留追加）
          if (preserved.has(c.id)) return false;
        }
        return true;
      });
    }
    setRfNodes((nds) => applyNodeChanges(applied as NodeChange<Node<TaskNodeData>>[], nds));
  }, []);

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    let applied = changes;
    if (shiftHeldRef.current) {
      const preserved = selectionStartSelectedEdgeIds.current;
      applied = changes.filter((c) => {
        if (c.type === 'select' && c.selected === false) {
          if (preserved.has(c.id)) return false;
        }
        return true;
      });
    }
    setRfEdges((eds) => applyEdgeChanges(applied, eds));
  }, []);

  // 框选开始：记录当前已选节点/边集，供 onNodesChange/onEdgesChange 区分「框外已选保留」与「框内→框外 deselect」
  const onSelectionStart = useCallback(() => {
    const nodes = reactFlow.getNodes();
    const edges = reactFlow.getEdges();
    selectionStartSelectedNodeIds.current = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
    selectionStartSelectedEdgeIds.current = new Set(edges.filter((e) => e.selected).map((e) => e.id));
  }, [reactFlow]);

  const onSelectionEnd = useCallback(() => {
    selectionStartSelectedNodeIds.current = new Set();
    selectionStartSelectedEdgeIds.current = new Set();
  }, []);

  // 单击边 = 选中边（不删除、不插入）。删除模式下点边直接删除。
  // Shift+点击边 = 加入多选（由 React Flow multiSelectionKeyCode 处理）
  const onEdgeClick: EdgeMouseHandler = useCallback((event, edge) => {
    // Shift/Ctrl/Cmd+点击走 React Flow 多选路径，不在此处理
    if (event.shiftKey || event.metaKey || event.ctrlKey) return;
    const state = useGraphStore.getState();
    if (deleteMode) {
      state.clearDangling();
      state.setFocus(null);
      removeEdge(edge.id);
      return;
    }
    state.clearDangling();
    state.setFocus(null);
    // 选中态由 React Flow 内部处理（onEdgesChange + applyEdgeChanges）
  }, [deleteMode, removeEdge]);

  // 双击边 = 快捷插入中点节点（无论是否选中、是否删除模式）
  const onEdgeDoubleClick: EdgeMouseHandler = useCallback((_, edge) => {
    const state = useGraphStore.getState();
    state.clearDangling();
    state.setFocus(null);
    state.batch(() => {
      const s = useGraphStore.getState();
      const edgeData = s.edges.find((e) => e.id === edge.id);
      if (!edgeData) return;
      const source = s.tasks.find((t) => t.id === edgeData.source);
      const target = s.tasks.find((t) => t.id === edgeData.target);
      if (!source || !target) return;
      const deadline = midpointDeadline(source.deadline, target.deadline);
      s.removeEdge(edge.id);
      const midId = s.addTask({ deadline });
      useGraphStore.getState().addEdge(edgeData.source, midId);
      useGraphStore.getState().addEdge(midId, edgeData.target);
      useGraphStore.getState().setFocus(midId);
      useGraphStore.getState().setEditing(midId);
    });
  }, []);

  // 拖动调整（需求 §5.4）：
  // - 横拖改 deadline + 级联（吸附到粒度格边界，Shift 精调预留未实现）
  // - 纵拖同深度层内重排 intraLayerOrder，跨层由 layout 自动回弹（深度由依赖推导）
  // 拖动期间 React Flow 用内部临时 position 渲染，松手后改 store → layout 重算 → 节点吸附到新位置。
  const onNodeDragStop = useCallback((_e: unknown, node: Node<TaskNodeData>) => {
    const state = useGraphStore.getState();
    state.clearDangling();
    const task = state.tasks.find((t) => t.id === node.id);
    if (!task) return;

    const beforeLayout = layoutGraph(state.tasks, state.edges, state.config);
    const cellIndex = flowXToCellIndex(node.position.x, beforeLayout.grid);
    const newDeadline = cellIndexToDeadline(cellIndex, beforeLayout.grid);

    // 多选拖动：选中节点共享同一时间位移，保持相对时间距离与拓扑结构；
    // 位移会被外部前驱（下界）/ 外部后继（上界）约束裁剪，松手后回落到约束边界。
    const selectedIds = reactFlow.getNodes().filter((n) => n.selected).map((n) => n.id);
    const groupIds = selectedIds.includes(node.id) ? selectedIds : [...selectedIds, node.id];
    if (groupIds.length > 1) {
      const plan = computeGroupShift(groupIds, node.id, newDeadline, state.tasks, state.edges);
      if (!plan || plan.deltaMs === 0) return;
      state.batch(() => {
        for (const [id, deadline] of plan.deadlines) {
          useGraphStore.getState().moveDeadline(id, deadline);
        }
      });
      return;
    }

    state.batch(() => {
      const r = moveDeadlineWithCascade(node.id, newDeadline);
      if (!r.ok) return; // 前驱违规回弹（layout 自动恢复原位置）
      // 纵拖同层重排：在新 cell + 同 depth 内按松手 Y 重新分配 intraLayerOrder
      const ns = useGraphStore.getState();
      const movedTask = ns.tasks.find((t) => t.id === node.id);
      if (!movedTask) return;
      const newLayout = layoutGraph(ns.tasks, ns.edges, ns.config);
      const depth = newLayout.depths.get(node.id) ?? 0;
      const origin = newLayout.grid.cells[0].start;
      const newCellIdx = deadlineToCellIndex(movedTask.deadline, ns.config.granularity, origin);
      const sameLayer = ns.tasks.filter(
        (t) =>
          t.id !== node.id &&
          newLayout.depths.get(t.id) === depth &&
          deadlineToCellIndex(t.deadline, ns.config.granularity, origin) === newCellIdx,
      );
      const withY = sameLayer.map((t) => ({
        id: t.id,
        y: newLayout.positions.get(t.id)?.y ?? 0,
        cur: t.intraLayerOrder ?? 0,
      }));
      withY.push({ id: node.id, y: node.position.y, cur: movedTask.intraLayerOrder ?? 0 });
      withY.sort((a, b) => a.y - b.y);
      withY.forEach((item, i) => {
        if (item.cur !== i) {
          ns.updateTask(item.id, { intraLayerOrder: i });
        }
      });
    });
  }, [moveDeadlineWithCascade, reactFlow]);

  return (
    <div className="editor-wrapper" ref={wrapperRef}>
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        connectionMode={ConnectionMode.Loose}
        onConnect={onConnect}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onSelectionStart={onSelectionStart}
        onSelectionEnd={onSelectionEnd}
        onPaneClick={onPaneClick}
        onNodeClick={onNodeClick}
        onNodeDoubleClick={onNodeDoubleClick}
        onEdgeClick={onEdgeClick}
        onEdgeDoubleClick={onEdgeDoubleClick}
        onNodeDragStop={onNodeDragStop}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        deleteKeyCode={null}
        proOptions={{ hideAttribution: true }}
        connectionRadius={60}
        // 设计工具模式（Figma 风格）：
        // - 平移：滚轮 / Space+拖 / 右键拖（panOnScroll + panOnDrag=[2] 右键 + panActivationKeyCode）
        // - 缩放：Ctrl/Cmd+滚轮（zoomOnScroll=false + zoomActivationKeyCode）
        // - 框选：拖空白（selectionOnDrag=true + selectionKeyCode=null，左键拖即框选）
        // - 多选点击：Shift/Ctrl/Cmd+点击节点/边（multiSelectionKeyCode 包含 Shift）
        // - 框选模式：Partial（部分在框内即选中），让框选更易选中节点+边
        panOnScroll
        panOnDrag={[2]}
        zoomOnScroll={false}
        zoomOnPinch
        zoomActivationKeyCode={['Meta', 'Control']}
        selectionOnDrag
        selectionKeyCode={null}
        selectionMode={SelectionMode.Partial}
        multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
        panActivationKeyCode="Space"
        zoomOnDoubleClick={false}
      >
        <TimeAxis grid={layout.grid} granularity={config.granularity} />
        <NodeCreatePreview grid={layout.grid} config={config} tasks={tasks} edges={edges} />
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#eee" />
      </ReactFlow>
    </div>
  );
}
