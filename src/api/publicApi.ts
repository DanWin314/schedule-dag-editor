import { useGraphStore } from '../store/graphStore';
import { Emitter } from './events';
import { getPredecessorClosure, getSuccessorClosure, computeDepths } from '../layout/depth';
import { deadlineToCellIndex, getOriginDate } from '../time/granularity';
import type { Task, DepEdge, TaskStatus, GranularityKind } from '../types';

export type EditorEvents = {
  'task:add': { task: Task };
  'task:remove': { id: string };
  'task:update': { id: string; patch: Partial<Task> };
  'edge:add': { edge: DepEdge };
  'edge:remove': { id: string };
  'status:change': { id: string; status: TaskStatus };
  'deadline:change': { id: string; deadline: string };
  'focus:change': { id: string | null };
};

const emitter = new Emitter<EditorEvents>();
let subscribed = false;

function ensureSubscription(): void {
  if (subscribed) return;
  subscribed = true;
  useGraphStore.subscribe((state, prev) => {
    const added = state.tasks.filter((t) => !prev.tasks.some((p) => p.id === t.id));
    const removed = prev.tasks.filter((t) => !state.tasks.some((s) => s.id === t.id));
    const updated = state.tasks.filter((t) => {
      const old = prev.tasks.find((p) => p.id === t.id);
      return old && (old.content !== t.content || old.type !== t.type || old.deadline !== t.deadline || old.status !== t.status);
    });
    for (const t of added) emitter.emit('task:add', { task: t });
    for (const t of removed) emitter.emit('task:remove', { id: t.id });
    for (const t of updated) {
      const old = prev.tasks.find((p) => p.id === t.id)!;
      emitter.emit('task:update', { id: t.id, patch: diffTask(old, t) });
      if (old.status !== t.status) emitter.emit('status:change', { id: t.id, status: t.status });
      if (old.deadline !== t.deadline) emitter.emit('deadline:change', { id: t.id, deadline: t.deadline });
    }

    const eAdded = state.edges.filter((e) => !prev.edges.some((p) => p.id === e.id));
    const eRemoved = prev.edges.filter((e) => !state.edges.some((s) => s.id === e.id));
    for (const e of eAdded) emitter.emit('edge:add', { edge: e });
    for (const e of eRemoved) emitter.emit('edge:remove', { id: e.id });

    if (state.focusId !== prev.focusId) {
      emitter.emit('focus:change', { id: state.focusId });
    }
  });
}

function diffTask(old: Task, cur: Task): Partial<Task> {
  const patch: Partial<Task> = {};
  if (old.content !== cur.content) patch.content = cur.content;
  if (old.type !== cur.type) patch.type = cur.type;
  if (old.deadline !== cur.deadline) patch.deadline = cur.deadline;
  if (old.status !== cur.status) patch.status = cur.status;
  return patch;
}

export const editor = {
  on<K extends keyof EditorEvents>(event: K, handler: (payload: EditorEvents[K]) => void): void {
    ensureSubscription();
    emitter.on(event, handler);
  },
  off<K extends keyof EditorEvents>(event: K, handler: (payload: EditorEvents[K]) => void): void {
    emitter.off(event, handler);
  },

  addTask(partial?: Partial<Task>): string {
    return useGraphStore.getState().addTask(partial);
  },
  updateTask(id: string, patch: Partial<Task>): void {
    useGraphStore.getState().updateTask(id, patch);
  },
  removeTask(id: string): void {
    useGraphStore.getState().removeTask(id);
  },
  setStatus(id: string, status: TaskStatus): void {
    useGraphStore.getState().setTaskStatus(id, status);
  },
  moveDeadline(id: string, deadline: string): void {
    useGraphStore.getState().moveDeadline(id, deadline);
  },
  addEdge(source: string, target: string): string | null {
    const state = useGraphStore.getState();
    if (!state.tasks.some((t) => t.id === source) || !state.tasks.some((t) => t.id === target)) return null;
    return state.addEdge(source, target);
  },
  removeEdge(id: string): void {
    useGraphStore.getState().removeEdge(id);
  },

  getTaskById(id: string): Task | undefined {
    return useGraphStore.getState().tasks.find((t) => t.id === id);
  },
  getPredecessors(id: string): string[] {
    const state = useGraphStore.getState();
    return [...getPredecessorClosure(id, state.tasks, state.edges)];
  },
  getSuccessors(id: string): string[] {
    const state = useGraphStore.getState();
    return [...getSuccessorClosure(id, state.tasks, state.edges)];
  },
  getByGranularityCell(cellIndex: number): string[] {
    const state = useGraphStore.getState();
    const origin = getOriginDate(state.tasks.map((t) => t.deadline));
    return state.tasks
      .filter((t) => deadlineToCellIndex(t.deadline, state.config.granularity, origin) === cellIndex)
      .map((t) => t.id);
  },
  getByDepth(depth: number): string[] {
    const state = useGraphStore.getState();
    const depths = computeDepths(state.tasks, state.edges);
    return state.tasks.filter((t) => depths.get(t.id) === depth).map((t) => t.id);
  },
  getDependencyClosure(id: string): string[] {
    return this.getPredecessors(id);
  },

  getGranularity(): GranularityKind {
    return useGraphStore.getState().config.granularity;
  },
  setGranularity(g: GranularityKind): void {
    useGraphStore.getState().setGranularity(g);
  },

  getAllTasks(): Task[] {
    return useGraphStore.getState().tasks;
  },
  getAllEdges(): DepEdge[] {
    return useGraphStore.getState().edges;
  },
};

declare global {
  interface Window {
    editor: typeof editor;
  }
}

if (typeof window !== 'undefined') {
  window.editor = editor;
}
