import { create } from 'zustand';
import type { Task, DepEdge, GraphConfig, TaskStatus, GranularityKind, ColorMode, GranularityLayoutMode } from '../types';
import { validateState, type PersistedState } from './persistence';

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

function persist(_state: GraphState): void {
  // 已改为内存状态：不再自动写入 localStorage。
  // 用户通过工具栏「导入/导出 JSON」主动管理文件。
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
    recordHistory(set, get);
    set((s) => ({
      tasks: s.tasks.map((t) => (t.id === id ? { ...t, status } : t)),
    }));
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
