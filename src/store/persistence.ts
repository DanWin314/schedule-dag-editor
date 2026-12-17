import type { Task, DepEdge, GraphConfig } from '../types';

/**
 * 持久化方案：File System Access API（原生打开/保存对话框 + 写回原文件）+ IndexedDB 草稿自动恢复。
 *
 * - **打开/保存**：优先用 File System Access API（showOpenFilePicker/showSaveFilePicker），
 *   Chrome/Edge 支持原生文件对话框，「保存」可写回当前打开的文件（像 Word 保存）；
 *   Firefox/Safari fallback 到隐藏 input/a 标签下载。
 * - **草稿恢复**：每次改动 debounce 自动暂存到 IndexedDB，下次打开若有草稿则恢复（含原文件 handle，
 *   若权限仍在则可继续「保存」写回原文件，否则走「另存为」）。「保存」成功后清空草稿。
 *
 * 文件格式（version=1）：
 * {
 *   "$schema": "schedule-dag-editor",
 *   "version": 1,
 *   "tasks": Task[],
 *   "edges": DepEdge[],
 *   "config": GraphConfig
 * }
 */

export interface PersistedState {
  tasks: Task[];
  edges: DepEdge[];
  config: GraphConfig;
}

interface PersistedFile {
  $schema: 'schedule-dag-editor';
  version: 1;
  tasks: Task[];
  edges: DepEdge[];
  config: GraphConfig;
}

const SCHEMA = 'schedule-dag-editor';
const VERSION = 1;

/** 序列化状态为 JSON 字符串 */
export function serializeState(state: PersistedState): string {
  const file: PersistedFile = {
    $schema: SCHEMA,
    version: VERSION,
    tasks: state.tasks,
    edges: state.edges,
    config: state.config,
  };
  return JSON.stringify(file, null, 2);
}

/** 解析 JSON 字符串为状态（含格式校验） */
export function parseState(json: string): PersistedState {
  const parsed = JSON.parse(json) as Partial<PersistedFile>;
  if (parsed.$schema !== SCHEMA) {
    throw new Error(`文件格式不正确：缺少 $schema="${SCHEMA}" 字段`);
  }
  if (parsed.version !== VERSION) {
    throw new Error(`不支持的版本：${parsed.version}（当前仅支持 v${VERSION}）`);
  }
  if (!Array.isArray(parsed.tasks) || !Array.isArray(parsed.edges) || !parsed.config) {
    throw new Error('文件内容不完整：缺少 tasks/edges/config');
  }
  return { tasks: parsed.tasks, edges: parsed.edges, config: parsed.config };
}

/** 导出状态为 JSON 文件下载（fallback / 另存为无 picker 时用） */
export function exportStateToFile(state: PersistedState, filename?: string): void {
  const blob = new Blob([serializeState(state)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  a.download = filename ?? `schedule-${ts}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * 从 File 对象导入状态（fallback：input[type=file] 选文件）。
 * @throws Error 格式非法时抛错
 */
export async function importStateFromFile(file: File): Promise<PersistedState> {
  const text = await file.text();
  return parseState(text);
}

/**
 * 校验状态是否合法（导入时用，防止脏数据破坏 store）。
 * 返回错误信息数组，空数组表示合法。
 */
export function validateState(state: Partial<PersistedState>): string[] {
  const errors: string[] = [];
  if (!Array.isArray(state.tasks)) {
    errors.push('tasks 不是数组');
  } else {
    for (const [i, t] of state.tasks.entries()) {
      if (typeof t?.id !== 'string') errors.push(`tasks[${i}].id 缺失或非字符串`);
      if (typeof t?.content !== 'string') errors.push(`tasks[${i}].content 缺失或非字符串`);
      if (typeof t?.type !== 'string') errors.push(`tasks[${i}].type 缺失或非字符串`);
      if (typeof t?.deadline !== 'string') errors.push(`tasks[${i}].deadline 缺失或非字符串`);
      if (!['todo', 'doing', 'done'].includes(t?.status ?? '')) errors.push(`tasks[${i}].status 非法`);
    }
  }
  if (!Array.isArray(state.edges)) {
    errors.push('edges 不是数组');
  } else {
    const taskIds = new Set((state.tasks ?? []).map((t) => t.id));
    for (const [i, e] of state.edges.entries()) {
      if (typeof e?.id !== 'string') errors.push(`edges[${i}].id 缺失或非字符串`);
      if (typeof e?.source !== 'string' || !taskIds.has(e.source)) errors.push(`edges[${i}].source 非法或不存在的 task id`);
      if (typeof e?.target !== 'string' || !taskIds.has(e.target)) errors.push(`edges[${i}].target 非法或不存在的 task id`);
    }
  }
  if (!state.config || typeof state.config !== 'object') {
    errors.push('config 缺失或非对象');
  }
  return errors;
}

// ============ File System Access API（原生打开/保存对话框） ============

const FILE_TYPES = [
  {
    description: '日程 DAG 文件',
    accept: { 'application/json': ['.json'] },
  },
] as const;

/** 是否支持 File System Access API（Chrome/Edge） */
export function supportsFileSystemAccess(): boolean {
  return typeof window !== 'undefined'
    && typeof (window as unknown as { showOpenFilePicker?: unknown }).showOpenFilePicker === 'function'
    && typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';
}

export interface OpenResult {
  state: PersistedState;
  /** 文件 handle（File System Access 模式下有，input fallback 无） */
  handle: FileSystemFileHandle | null;
}

/**
 * 用 File System Access API 打开文件（原生对话框），返回状态 + handle。
 * 不支持或用户取消时返回 null。
 * @throws Error 文件格式非法
 */
export async function openFileWithPicker(): Promise<OpenResult | null> {
  if (!supportsFileSystemAccess()) return null;
  try {
    const [handle] = await (window as unknown as {
      showOpenFilePicker: (opts: { types: typeof FILE_TYPES }) => Promise<FileSystemFileHandle[]>;
    }).showOpenFilePicker({ types: FILE_TYPES });
    const file = await handle.getFile();
    const text = await file.text();
    const state = parseState(text);
    return { state, handle };
  } catch (e) {
    // 用户取消（AbortError）静默返回 null
    if (e instanceof DOMException && e.name === 'AbortError') return null;
    throw e;
  }
}

/**
 * 用 File System Access API 另存为新文件（原生保存对话框），返回新 handle。
 * 不支持或用户取消时返回 null（调用方应 fallback 到 exportStateToFile 下载）。
 */
export async function saveFileAsWithPicker(
  state: PersistedState,
  suggestedName = 'schedule.json',
): Promise<FileSystemFileHandle | null> {
  if (!supportsFileSystemAccess()) return null;
  try {
    const handle = await (window as unknown as {
      showSaveFilePicker: (opts: { types: typeof FILE_TYPES; suggestedName: string }) => Promise<FileSystemFileHandle>;
    }).showSaveFilePicker({ types: FILE_TYPES, suggestedName });
    await writeStateToHandle(handle, state);
    return handle;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return null;
    throw e;
  }
}

/** 写回现有 handle（保存） */
export async function writeStateToHandle(
  handle: FileSystemFileHandle,
  state: PersistedState,
): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(serializeState(state));
  await writable.close();
}

/**
 * 校验对 handle 的读写权限（File System Access 模式下，刷新后需重新确认）。
 * mode='read' 或 'readwrite'，返回是否有权限；若无权限则尝试 requestPermission（需用户手势）。
 */
export async function verifyPermission(
  handle: FileSystemFileHandle,
  mode: 'read' | 'readwrite' = 'readwrite',
): Promise<boolean> {
  const anyHandle = handle as unknown as {
    queryPermission?: (opts: { mode: string }) => Promise<PermissionState>;
    requestPermission?: (opts: { mode: string }) => Promise<PermissionState>;
  };
  const query = anyHandle.queryPermission;
  const request = anyHandle.requestPermission;
  if (!query) return false;
  const opts = { mode };
  if ((await query(opts)) === 'granted') return true;
  if (request && (await request(opts)) === 'granted') return true;
  return false;
}

// ============ IndexedDB 草稿自动恢复 ============

const DB_NAME = 'schedule-dag-editor';
const DB_VERSION = 1;
const DRAFT_STORE = 'drafts';
const DRAFT_KEY = 'current';

interface DraftRecord {
  state: PersistedState;
  /** 打开文件时的 handle（可选，恢复后可继续「保存」写回原文件） */
  fileHandle?: FileSystemFileHandle;
  /** 最后改动时间戳 */
  timestamp: number;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB 不可用'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DRAFT_STORE)) {
        db.createObjectStore(DRAFT_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** 写草稿（含可选 handle，每次改动 debounce 调用） */
export async function putDraft(state: PersistedState, fileHandle?: FileSystemFileHandle | null): Promise<void> {
  try {
    const db = await openDB();
    const record: DraftRecord = {
      state,
      fileHandle: fileHandle ?? undefined,
      timestamp: Date.now(),
    };
    const tx = db.transaction(DRAFT_STORE, 'readwrite');
    tx.objectStore(DRAFT_STORE).put(record, DRAFT_KEY);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.error('[persistence] putDraft failed', e);
  }
}

/** 读草稿（启动时用，无草稿返回 null） */
export async function getDraft(): Promise<DraftRecord | null> {
  try {
    const db = await openDB();
    const tx = db.transaction(DRAFT_STORE, 'readonly');
    const req = tx.objectStore(DRAFT_STORE).get(DRAFT_KEY);
    const result = await new Promise<DraftRecord | null>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch (e) {
    console.error('[persistence] getDraft failed', e);
    return null;
  }
}

/** 清草稿（保存成功后调，已存到文件不再需草稿） */
export async function clearDraft(): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction(DRAFT_STORE, 'readwrite');
    tx.objectStore(DRAFT_STORE).delete(DRAFT_KEY);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.error('[persistence] clearDraft failed', e);
  }
}
