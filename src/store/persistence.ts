import type { Task, DepEdge, GraphConfig } from '../types';

/**
 * 持久化方案：纯内存状态 + 用户主动导入/导出 JSON 文件。
 *
 * 早期版本用 localStorage 自动保存，但 localStorage 跨设备/浏览器不同步、
 * 清缓存即丢失、无法纳入版本控制。改为文件导入导出后，用户可把 .json 文件
 * 存入本地仓库（git 管理）、跨设备同步、分享给他人。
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

/** 导出状态为 JSON 文件并下载 */
export function exportStateToFile(state: PersistedState, filename?: string): void {
  const file: PersistedFile = {
    $schema: SCHEMA,
    version: VERSION,
    tasks: state.tasks,
    edges: state.edges,
    config: state.config,
  };
  const json = JSON.stringify(file, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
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
 * 从 File 对象导入状态。
 * @throws Error 格式非法时抛错（调用方负责 UI 提示）
 */
export async function importStateFromFile(file: File): Promise<PersistedState> {
  const text = await file.text();
  const parsed = JSON.parse(text) as Partial<PersistedFile>;
  if (parsed.$schema !== SCHEMA) {
    throw new Error(`文件格式不正确：缺少 $schema="${SCHEMA}" 字段`);
  }
  if (parsed.version !== VERSION) {
    throw new Error(`不支持的版本：${parsed.version}（当前仅支持 v${VERSION}）`);
  }
  if (!Array.isArray(parsed.tasks) || !Array.isArray(parsed.edges) || !parsed.config) {
    throw new Error('文件内容不完整：缺少 tasks/edges/config');
  }
  return {
    tasks: parsed.tasks,
    edges: parsed.edges,
    config: parsed.config,
  };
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
