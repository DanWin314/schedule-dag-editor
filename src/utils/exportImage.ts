import { toCanvas } from 'html-to-image';
import type { ReactFlowInstance } from '@xyflow/react';
import { layoutGraph, measureNodes } from '../layout/position';
import type { Task, DepEdge, GraphConfig, Position } from '../types';
import { LAYOUT_METRICS } from '../types';

/**
 * 导出整个画布为 PNG 图片并下载。
 *
 * 边界 = 所有任务节点的 bounding box（X 由最早/最晚 deadline 任务决定，Y 由节点纵向分布决定）
 * + 顶部时间轴区域 + padding。
 *
 * 流程：
 * 1. 算所有节点 bounding box（flow 坐标）
 * 2. 保存当前 viewport，临时 setViewport({x:0, y:0, zoom:1})，让 flow 坐标 = DOM 坐标
 * 3. toCanvas 截 `.react-flow__viewport`，pixelRatio=2
 * 4. canvas 裁剪到边界（含时间轴 Y 起点 0 + padding）
 * 5. toBlob → 下载 → 恢复原 viewport
 *
 * @returns 成功返回 true，无任务或失败返回 false
 */
export async function exportCanvasImage(
  reactFlow: ReactFlowInstance,
  tasks: Task[],
  edges: DepEdge[],
  config: GraphConfig,
): Promise<boolean> {
  if (tasks.length === 0) return false;

  // 1. 算 layout + 节点尺寸 + bounding box（flow 坐标）
  const layout = layoutGraph(tasks, edges, config);
  const measures = measureNodes(tasks);
  const measureMap = new Map(measures.map((m) => [m.id, m]));

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const task of tasks) {
    const pos = layout.positions.get(task.id);
    if (!pos) continue;
    const m = measureMap.get(task.id);
    const w = m?.width ?? LAYOUT_METRICS.nodeMinWidth;
    const h = m?.height ?? LAYOUT_METRICS.nodeMinHeight;
    if (pos.x < minX) minX = pos.x;
    if (pos.y < minY) minY = pos.y;
    if (pos.x + w > maxX) maxX = pos.x + w;
    if (pos.y + h > maxY) maxY = pos.y + h;
  }
  if (!Number.isFinite(minX)) return false;

  // Y 上界含时间轴（时间轴在 gridTop 上方，从 0 开始）
  const timeAxisTop = 0;
  const padding = 40;
  const boundX = minX - padding;
  const boundY = Math.min(minY, timeAxisTop) - padding;
  const boundW = maxX - minX + padding * 2;
  const boundH = maxY - Math.min(minY, timeAxisTop) + padding * 2;

  // 2. 保存 viewport，临时设为 origin（zoom=1, transform=0），让 flow 坐标 = DOM 坐标
  const savedViewport = reactFlow.getViewport();
  const viewportEl = document.querySelector<HTMLElement>('.react-flow__viewport');
  if (!viewportEl) return false;

  reactFlow.setViewport({ x: 0, y: 0, zoom: 1 });

  // 等下一帧让 DOM 应用新 viewport
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

  try {
    // 3. 截图整个 viewport（zoom=1 时 DOM 坐标 = flow 坐标）
    const fullCanvas = await toCanvas(viewportEl, {
      backgroundColor: '#ffffff',
      pixelRatio: 2,
      // 排除 React Flow 的控制按钮等 UI 装饰，只保留 viewport 内容
      filter: (node) => {
        if (!(node instanceof HTMLElement)) return true;
        // 排除 controls/attribution（proOptions 已隐藏 attribution，保险起见再过滤）
        const cls = node.className;
        if (typeof cls === 'string' && /react-flow__(controls|attribution)/.test(cls)) return false;
        return true;
      },
    });

    // 4. 裁剪到边界（DOM 坐标 = flow 坐标，pixelRatio=2 缩放）
    const pr = 2;
    const sx = boundX * pr;
    const sy = boundY * pr;
    const sw = boundW * pr;
    const sh = boundH * pr;

    // 防越界
    const cw = Math.min(sw, fullCanvas.width - sx);
    const ch = Math.min(sh, fullCanvas.height - sy);
    if (cw <= 0 || ch <= 0) return false;

    const cropped = document.createElement('canvas');
    cropped.width = cw;
    cropped.height = ch;
    const ctx = cropped.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(fullCanvas, sx, sy, cw, ch, 0, 0, cw, ch);

    // 5. 下载
    const blob = await new Promise<Blob | null>((resolve) =>
      cropped.toBlob((b) => resolve(b), 'image/png'),
    );
    if (!blob) return false;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    a.download = `schedule-${ts}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return true;
  } finally {
    // 恢复原 viewport
    reactFlow.setViewport(savedViewport);
  }
}

/** 计算节点 bounding box（供测试/调试用，exportCanvasImage 内部也用同样逻辑） */
export function computeBoundingBox(
  positions: Map<string, Position>,
  measures: { id: string; width: number; height: number }[],
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (positions.size === 0) return null;
  const measureMap = new Map(measures.map((m) => [m.id, m]));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [id, pos] of positions) {
    const m = measureMap.get(id);
    const w = m?.width ?? LAYOUT_METRICS.nodeMinWidth;
    const h = m?.height ?? LAYOUT_METRICS.nodeMinHeight;
    if (pos.x < minX) minX = pos.x;
    if (pos.y < minY) minY = pos.y;
    if (pos.x + w > maxX) maxX = pos.x + w;
    if (pos.y + h > maxY) maxY = pos.y + h;
  }
  return { minX, minY, maxX, maxY };
}
