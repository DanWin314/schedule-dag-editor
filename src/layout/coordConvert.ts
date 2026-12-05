import type { GridGeometry, GranularityKind } from '../types';
import { LAYOUT_METRICS } from '../types';
import { advanceCellStart, earlierCellDeadline } from '../time/granularity';

/**
 * flow X 坐标 → cell 索引。支持外推：
 * - x 在 grid 范围内：返回对应 cell 索引（0..length-1）
 * - x 超出右侧（x >= totalWidth）：用最后一个 cell 宽度外推，返回 >= length 的索引
 * - x 超出左侧（x < gridLeft）：用第一个 cell 宽度外推，返回负索引
 *
 * 取消上下限 clamp，让点击/拖动到 grid 范围外也能定位到对应粒度格。
 */
export function flowXToCellIndex(x: number, grid: GridGeometry): number {
  if (grid.cellWidths.length === 0) return 0;
  const firstW = grid.cellWidths[0];
  // 左侧外推（x < gridLeft）：用第一个 cell 宽度
  if (x < LAYOUT_METRICS.gridLeft) {
    const underflow = LAYOUT_METRICS.gridLeft - x;
    return -Math.floor(underflow / firstW) - 1;
  }
  let acc = LAYOUT_METRICS.gridLeft;
  for (let i = 0; i < grid.cellWidths.length; i++) {
    const w = grid.cellWidths[i];
    if (x < acc + w) return i;
    acc += w;
  }
  // 右侧外推：用最后一个 cell 宽度
  const lastW = grid.cellWidths[grid.cellWidths.length - 1] ?? LAYOUT_METRICS.equalCellWidth;
  const overflow = x - acc;
  return grid.cellWidths.length + Math.floor(overflow / lastW);
}

/**
 * cell 索引 → deadline（ISO 字符串）。支持外推：
 * - 索引在 [0, cells.length) 内：返回 cells[index].start
 * - 索引 >= cells.length：从最后一个 cell 起始用 advanceCellStart 向右推进
 * - 索引 < 0：从 origin 用 earlierCellDeadline 向左回退
 *
 * 外推需要 granularity，从 grid.granularity 读取。
 */
export function cellIndexToDeadline(index: number, grid: GridGeometry): string {
  if (index >= 0 && index < grid.cells.length) {
    return grid.cells[index].start.toISOString();
  }
  if (grid.cells.length === 0) return new Date().toISOString();
  const granularity: GranularityKind = grid.granularity ?? 'day';
  if (index >= grid.cells.length) {
    // 向右外推
    let cur = grid.cells[grid.cells.length - 1].start;
    for (let i = grid.cells.length; i <= index; i++) {
      cur = advanceCellStart(cur, granularity);
    }
    return cur.toISOString();
  }
  // 向左外推（index < 0）
  let cur = grid.cells[0].start.toISOString();
  for (let i = 0; i > index; i--) {
    cur = earlierCellDeadline(cur, granularity);
  }
  return cur;
}

export function nextCellDeadline(
  currentDeadline: string,
  _granularity: GranularityKind,
  grid: GridGeometry,
): string {
  const currentIndex = findCellIndexByDeadline(currentDeadline, grid);
  const nextIndex = Math.min(currentIndex + 1, grid.cells.length - 1);
  return cellIndexToDeadline(nextIndex, grid);
}

export function prevCellDeadline(
  currentDeadline: string,
  _granularity: GranularityKind,
  grid: GridGeometry,
): string {
  const currentIndex = findCellIndexByDeadline(currentDeadline, grid);
  const prevIndex = Math.max(currentIndex - 1, 0);
  return cellIndexToDeadline(prevIndex, grid);
}

export function findCellIndexByDeadline(deadline: string, grid: GridGeometry): number {
  const t = new Date(deadline).getTime();
  for (let i = 0; i < grid.cells.length; i++) {
    const cell = grid.cells[i];
    if (t >= cell.start.getTime() && t < cell.end.getTime()) return i;
  }
  return 0;
}

export function midpointDeadline(deadlineA: string, deadlineB: string): string {
  const ta = new Date(deadlineA).getTime();
  const tb = new Date(deadlineB).getTime();
  return new Date((ta + tb) / 2).toISOString();
}
