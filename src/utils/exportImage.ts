import { toCanvas } from 'html-to-image';
import type { ReactFlowInstance } from '@xyflow/react';
import { layoutGraph, measureNodes } from '../layout/position';
import type { Task, DepEdge, GraphConfig, Position } from '../types';
import { LAYOUT_METRICS } from '../types';

/**
 * 导出整个画布为 PNG 图片并下载。
 *
 * 边界 = 所有任务节点的 bounding box（X 由最早/最晚 deadline 任务决定，Y 由节点纵向分布决定）
 * + 顶部时间轴区域 + 四边 padding。
 *
 * 流程：
 * 1. 算所有节点 bounding box（flow 坐标，含时间轴 Y 起点 0 + padding）
 * 2. 临时把 `.react-flow` 容器尺寸设为 boundW × boundH（触发 ResizeObserver → TimeAxis 重渲染覆盖全部范围）
 * 3. setViewport({ x: -boundX, y: -boundY, zoom: 1 })：让 bounding box 左上角对齐容器原点
 * 4. 等双 rAF（ResizeObserver + TimeAxis 渲染完成）
 * 5. toCanvas 截 `.react-flow`（pixelRatio=2，白底，过滤 controls/attribution）
 * 6. toBlob 下载 → 恢复容器尺寸 + viewport
 *
 * 为何改容器尺寸而非用 html-to-image 的 width/height 选项：
 *   TimeAxis 用 useStore 的 width/height 算可见范围（visLeft/visRight），只渲染可见范围的竖线/文字。
 *   html-to-image 的 width/height 选项只改克隆尺寸，不影响原 DOM 的 useStore，TimeAxis 仍只渲染原可见范围。
 *   必须改原 `.react-flow` 尺寸让 ResizeObserver 触发，TimeAxis 才会渲染全部 bounding box 范围。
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

  // Y 上界含时间轴（时间轴文字在 gridTop-12，竖线从 0 向下；取 0 为上界）
  const padding = 40;
  const boundX = minX - padding;
  const boundY = Math.min(minY, 0) - padding;
  const boundW = Math.max(maxX - minX, 1) + padding * 2;
  const boundH = Math.max(maxY - Math.min(minY, 0), 1) + padding * 2;

  // 2. 保存原状态，临时改容器尺寸 + viewport
  const container = document.querySelector<HTMLElement>('.react-flow');
  if (!container) return false;
  const savedWidth = container.style.width;
  const savedHeight = container.style.height;
  const savedViewport = reactFlow.getViewport();

  container.style.width = `${boundW}px`;
  container.style.height = `${boundH}px`;
  reactFlow.setViewport({ x: -boundX, y: -boundY, zoom: 1 });

  // 等双 rAF：第一帧 ResizeObserver 触发 useStore 更新，第二帧 TimeAxis 重新渲染
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

  try {
    const canvas = await toCanvas(container, {
      backgroundColor: '#ffffff',
      pixelRatio: 2,
      filter: (node) => {
        if (!(node instanceof HTMLElement)) return true;
        const cls = node.className;
        if (typeof cls === 'string' && /react-flow__(controls|attribution)/.test(cls)) return false;
        return true;
      },
    });

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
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
    // 恢复容器尺寸 + viewport
    container.style.width = savedWidth;
    container.style.height = savedHeight;
    reactFlow.setViewport(savedViewport);
    // 等一帧让 React Flow 重新计算
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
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
