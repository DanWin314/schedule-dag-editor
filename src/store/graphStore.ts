import { create } from 'zustand';
import type { Task, DepEdge, GraphConfig, TaskStatus, GranularityKind, ColorMode, GranularityLayoutMode } from '../types';
import {
  validateState,
  putDraft,
  getDraft,
  clearDraft,
  type PersistedState,
} from './persistence';
import { getPredecessorClosure, getSuccessorClosure } from '../layout/depth';

function genId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

// Batch 模式：把多次 mutation 合并为单条历史记录。
// 进入 batch 后，第一次 mutation 才真正 snapshot 入栈（懒记录），
// 这样 validate 失败或空操作的 batch 不会污染 undo 栈。
let batching = false;
let batchDirty = false;

interface Snapshot {
  tasks: Task[];
  edges: DepEdge[];
  config: GraphConfig;
}

interface GraphState extends Snapshot {
  focusId: string | null;
  deleteMode: boolean;
  danglingNodeIds: string[];
  editingNodeId: string | null;
  past: Snapshot[];
  future: Snapshot[];
  /** 当前打开的文件 handle（File System Access 模式，保存时写回；input fallback 无） */
  currentFileHandle: FileSystemFileHandle | null;
  /** 有未保存改动（标题栏显示 *） */
  dirty: boolean;

  addTask: (task?: Partial<Task>) => string;
  removeTask: (id: string) => void;
  updateTask: (id: string, patch: Partial<Task>) => void;
  setTaskStatus: (id: string, status: TaskStatus) => void;
  moveDeadline: (id: string, deadline: string) => void;
  replaceTasks: (tasks: Task[], edges: DepEdge[]) => void;

  addEdge: (source: string, target: string) => string;
  removeEdge: (id: string) => void;
  removeEdgesByNode: (nodeId: string) => void;

  setFocus: (id: string | null) => void;
  toggleDeleteMode: () => void;
  setDeleteMode: (v: boolean) => void;
  setDangling: (ids: string[]) => void;
  clearDangling: () => void;
  setEditing: (id: string | null) => void;

  setGranularity: (g: GranularityKind) => void;
  setGranularityLayoutMode: (m: GranularityLayoutMode) => void;
  setColorMode: (m: ColorMode) => void;

  undo: () => void;
  redo: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  loadPersisted: () => void;
  importState: (state: PersistedState) => void;
  exportState: () => PersistedState;
  /** 保存成功后调用：设 currentFileHandle + 清 dirty + 清草稿 */
  markSaved: (handle: FileSystemFileHandle | null) => void;
  /** 启动时调：读 IndexedDB 草稿，有则恢复（含 handle），返回是否恢复 */
  loadDraft: () => Promise<boolean>;
  batch: <T>(fn: () => T) => T;
}

const DEFAULT_CONFIG: GraphConfig = {
  granularity: 'day',
  granularityLayoutMode: 'equal',
  colorMode: 'progress',
};

function snapshot(s: GraphState): Snapshot {
  return {
    tasks: s.tasks.map((t) => ({ ...t })),
    edges: s.edges.map((e) => ({ ...e })),
    config: { ...s.config },
  };
}

// 草稿自动暂存 debounce timer（每次改动后延迟写入 IndexedDB，避免高频写入）
let draftTimer: ReturnType<typeof setTimeout> | null = null;

function persist(state: GraphState): void {
  // 标记 dirty（有未保存改动）+ debounce 写 IndexedDB 草稿（防丢失）
  // 真正的「保存」由 store.markSaved 触发（写文件 + 清草稿 + 清 dirty）
  useGraphStore.setState({ dirty: true });
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    putDraft(
      { tasks: state.tasks, edges: state.edges, config: state.config },
      state.currentFileHandle,
    ).catch(() => {});
  }, 500);
}

function recordHistory(set: (fn: (s: GraphState) => Partial<GraphState>) => void, get: () => GraphState): void {
  if (batching) {
    if (batchDirty) return;
    const snap = snapshot(get());
    set((s) => ({ past: [...s.past, snap].slice(-100), future: [] }));
    batchDirty = true;
    return;
  }
  const snap = snapshot(get());
  set((s) => ({ past: [...s.past, snap].slice(-100), future: [] }));
}

// 新日程默认标题的全局递增计数器（仅内存，不持久化）。
// 每次新建 +1，删除不影响，页面刷新重置为 1。
let newNodeCounter = 0;

function nextDefaultContent(): string {
  newNodeCounter += 1;
  return `新日程${newNodeCounter}`;
}

export const useGraphStore = create<GraphState>((set, get) => ({
  tasks: [],
  edges: [],
  config: DEFAULT_CONFIG,
  focusId: null,
  deleteMode: false,
  danglingNodeIds: [],
  editingNodeId: null,
  past: [],
  future: [],
  currentFileHandle: null,
  dirty: false,

  addTask: (task?: Partial<Task>) => {
    recordHistory(set, get);
    const id = genId();
    const now = new Date();
    const defaultDeadline = now.toISOString();
    const newTask: Task = {
      id,
      content: task?.content ?? nextDefaultContent(),
      type: task?.type ?? 'default',
      deadline: task?.deadline ?? defaultDeadline,
      status: task?.status ?? 'todo',
      intraLayerOrder: task?.intraLayerOrder,
    };
    set((s) => ({ tasks: [...s.tasks, newTask] }));
    persist(get());
    return id;
  },

  removeTask: (id) => {
    recordHistory(set, get);
    set((s) => ({
      tasks: s.tasks.filter((t) => t.id !== id),
      edges: s.edges.filter((e) => e.source !== id && e.target !== id),
      focusId: s.focusId === id ? null : s.focusId,
    }));
    persist(get());
  },

  updateTask: (id, patch) => {
    recordHistory(set, get);
    set((s) => ({
      tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    }));
    persist(get());
  },

  setTaskStatus: (id, status) => {
    // 状态级联（用 batch 包裹，合并为单条历史，Ctrl+Z 一次撤销）：
    //   todo → doing/done：前驱闭包（所有上游）标为 done
    //   done → todo/doing：后继闭包（所有下游）标为 todo
    //   其他转换（doing→done、doing→todo 等）不级联
    get().batch(() => {
      const s = get();
      const cur = s.tasks.find((t) => t.id === id);
      if (!cur) return;
      const oldStatus = cur.status;
      if (oldStatus === status) return;

      // id → 新 status 的待更新集合
      const updates = new Map<string, TaskStatus>();
      updates.set(id, status);

      if (status === 'done' && oldStatus !== 'done') {
        // 切到 done（无论从 todo 还是 doing）：前驱闭包标 done（跳过已是 done 的，避免无意义改动）
        const preds = getPredecessorClosure(id, s.tasks, s.edges);
        for (const pid of preds) {
          const t = s.tasks.find((tt) => tt.id === pid);
          if (t && t.status !== 'done') updates.set(pid, 'done');
        }
      } else if (oldStatus === 'done' && (status === 'todo' || status === 'doing')) {
        // 后继闭包标 todo（跳过已是 todo 的）
        const succs = getSuccessorClosure(id, s.tasks, s.edges);
        for (const sid of succs) {
          const t = s.tasks.find((tt) => tt.id === sid);
          if (t && t.status !== 'todo') updates.set(sid, 'todo');
        }
      }

      // 一次 set 应用所有改动（batch 内 recordHistory 懒记录一次 snapshot）
      recordHistory(set, get);
      set((st) => ({
        tasks: st.tasks.map((t) => {
          const ns = updates.get(t.id);
          return ns ? { ...t, status: ns } : t;
        }),
      }));
    });
    persist(get());
  },

  moveDeadline: (id, deadline) => {
    recordHistory(set, get);
    set((s) => ({
      tasks: s.tasks.map((t) => (t.id === id ? { ...t, deadline } : t)),
    }));
    persist(get());
  },

  replaceTasks: (tasks, edges) => {
    recordHistory(set, get);
    set(() => ({ tasks: tasks.map((t) => ({ ...t })), edges: edges.map((e) => ({ ...e })) }));
    persist(get());
  },

  addEdge: (source, target) => {
    recordHistory(set, get);
    const id = genId();
    set((s) => {
      const exists = s.edges.some((e) => e.source === source && e.target === target);
      if (exists) return {};
      return { edges: [...s.edges, { id, source, target }] };
    });
    persist(get());
    return id;
  },

  removeEdge: (id) => {
    recordHistory(set, get);
    set((s) => ({ edges: s.edges.filter((e) => e.id !== id) }));
    persist(get());
  },

  removeEdgesByNode: (nodeId) => {
    recordHistory(set, get);
    set((s) => ({ edges: s.edges.filter((e) => e.source !== nodeId && e.target !== nodeId) }));
    persist(get());
  },

  setFocus: (id) => set(() => ({ focusId: id })),
  toggleDeleteMode: () => set((s) => ({ deleteMode: !s.deleteMode })),
  setDeleteMode: (v) => set(() => ({ deleteMode: v })),
  setDangling: (ids) => set(() => ({ danglingNodeIds: ids })),
  clearDangling: () => set((s) => (s.danglingNodeIds.length === 0 ? {} : { danglingNodeIds: [] })),
  setEditing: (id) => set(() => ({ editingNodeId: id })),

  setGranularity: (g) => {
    recordHistory(set, get);
    set((s) => ({ config: { ...s.config, granularity: g } }));
    persist(get());
  },
  setGranularityLayoutMode: (m) => {
    recordHistory(set, get);
    set((s) => ({ config: { ...s.config, granularityLayoutMode: m } }));
    persist(get());
  },
  setColorMode: (m) => {
    set((s) => ({ config: { ...s.config, colorMode: m } }));
  },

  undo: () => {
    set((s) => {
      if (s.past.length === 0) return {};
      const prev = s.past[s.past.length - 1];
      const cur = snapshot(s);
      return {
        ...prev,
        danglingNodeIds: [],
        editingNodeId: null,
        past: s.past.slice(0, -1),
        future: [cur, ...s.future].slice(0, 100),
      };
    });
    persist(get());
  },

  redo: () => {
    set((s) => {
      if (s.future.length === 0) return {};
      const next = s.future[0];
      const cur = snapshot(s);
      return {
        ...next,
        danglingNodeIds: [],
        editingNodeId: null,
        past: [...s.past, cur].slice(-100),
        future: s.future.slice(1),
      };
    });
    persist(get());
  },

  canUndo: () => get().past.length > 0,
  canRedo: () => get().future.length > 0,

  loadPersisted: () => {
    // 已改为内存状态：不再从 localStorage 自动加载。
    // 用户通过工具栏「导入 JSON」主动加载文件。
  },

  importState: (state) => {
    const errors = validateState(state);
    if (errors.length > 0) {
      throw new Error(`导入校验失败：\n${errors.join('\n')}`);
    }
    set(() => ({
      tasks: state.tasks.map((t) => ({ ...t })),
      edges: state.edges.map((e) => ({ ...e })),
      config: { ...state.config },
      past: [],
      future: [],
      danglingNodeIds: [],
      editingNodeId: null,
      focusId: null,
      // 导入后内容未保存（直到用户「保存」），dirty=true
      // handle 不在此设（打开文件用 markSaved/loadDraft 设）
      currentFileHandle: null,
      dirty: true,
    }));
  },

  exportState: () => {
    const s = get();
    return {
      tasks: s.tasks.map((t) => ({ ...t })),
      edges: s.edges.map((e) => ({ ...e })),
      config: { ...s.config },
    };
  },

  markSaved: (handle) => {
    set(() => ({ currentFileHandle: handle, dirty: false }));
    clearDraft().catch(() => {});
  },

  loadDraft: async () => {
    const draft = await getDraft();
    if (!draft) return false;
    const errors = validateState(draft.state);
    if (errors.length > 0) {
      // 草稿损坏，清掉避免反复加载失败
      clearDraft().catch(() => {});
      return false;
    }
    set(() => ({
      tasks: draft.state.tasks.map((t) => ({ ...t })),
      edges: draft.state.edges.map((e) => ({ ...e })),
      config: { ...draft.state.config },
      past: [],
      future: [],
      danglingNodeIds: [],
      editingNodeId: null,
      focusId: null,
      // 恢复草稿：保留原文件 handle（若权限仍在可继续「保存」写回，否则走「另存为」）
      // dirty=true：草稿是未保存内容，用户需主动「保存」
      currentFileHandle: draft.fileHandle ?? null,
      dirty: true,
    }));
    return true;
  },

  batch: (fn) => {
    if (batching) return fn();
    batching = true;
    batchDirty = false;
    try {
      return fn();
    } finally {
      batching = false;
      batchDirty = false;
      persist(get());
    }
  },
}));

export function getStore(): GraphState {
  return useGraphStore.getState();
}
