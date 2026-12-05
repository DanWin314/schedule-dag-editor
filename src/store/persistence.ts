import type { Task, DepEdge, GraphConfig } from '../types';

const STORAGE_KEY = 'schedule-dag-editor:v1';

export interface PersistedState {
  tasks: Task[];
  edges: DepEdge[];
  config: GraphConfig;
}

export function saveGraph(state: PersistedState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.error('[persistence] save failed', e);
  }
}

export function loadGraph(): PersistedState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedState;
    if (!Array.isArray(parsed.tasks) || !Array.isArray(parsed.edges) || !parsed.config) {
      return null;
    }
    return parsed;
  } catch (e) {
    console.error('[persistence] load failed', e);
    return null;
  }
}

export function clearGraph(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (e) {
    console.error('[persistence] clear failed', e);
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

export function saveGraphDebounced(state: PersistedState, delayMs = 500): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveGraph(state), delayMs);
}
