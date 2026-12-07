import type { Task, DepEdge, GraphConfig, Position, GridGeometry, LayoutResult, GridCell } from '../types';
import { LAYOUT_METRICS } from '../types';
import { computeDepths, buildAdjacencyMaps } from './depth';
import { buildGridCells, deadlineToCellIndex, getOriginDate } from '../time/granularity';

export interface NodeMeasure {
  id: string;
  width: number;
  height: number;
}

/** 交叉最小化用的虚拟节点（跨层边在中间列的占位） */
interface DummyNode {
  id: string;
  isDummy: true;
  /** 关联边 id（用于查前驱/后继） */
  edgeId: string;
  /** 虚拟节点高度（占位用，便于 barycenter 区分） */
  height: number;
}

type CellNode = Task | DummyNode;

function isDummy(n: CellNode): n is DummyNode {
  return 'isDummy' in n;
}

export function measureNodes(tasks: Task[]): NodeMeasure[] {
  return tasks.map((t) => {
    const charWidth = 14;
    const lineCount = (t.content.match(/\n/g)?.length ?? 0) + 1;
    const maxLineLen = t.content.split('\n').reduce((m, l) => Math.max(m, l.length), 0);
    const width = Math.max(LAYOUT_METRICS.nodeMinWidth, maxLineLen * charWidth + LAYOUT_METRICS.cellPadding * 2);
    const height = Math.max(LAYOUT_METRICS.nodeMinHeight, lineCount * 22 + LAYOUT_METRICS.cellPadding * 2);
    return { id: t.id, width, height };
  });
}

export function computeCellWidths(
  cells: GridCell[],
  tasks: Task[],
  measures: NodeMeasure[],
  config: GraphConfig,
  depths: Map<string, number>,
  origin: Date,
): number[] {
  if (config.granularityLayoutMode === 'equal') {
    return cells.map(() => LAYOUT_METRICS.equalCellWidth);
  }

  const measureMap = new Map(measures.map((m) => [m.id, m]));
  // 每格按 depth 分列，每列宽度 = 该列节点最大宽度
  // 格宽 = 各列宽度之和 + 列间 gap + padding
  const cellColumnWidths = new Map<number, Map<number, number>>();

  for (const t of tasks) {
    const cellIdx = deadlineToCellIndex(t.deadline, config.granularity, origin);
    const measure = measureMap.get(t.id);
    if (!measure) continue;
    const depth = depths.get(t.id) ?? 0;
    if (!cellColumnWidths.has(cellIdx)) cellColumnWidths.set(cellIdx, new Map());
    const colMap = cellColumnWidths.get(cellIdx)!;
    const cur = colMap.get(depth) ?? 0;
    if (measure.width > cur) colMap.set(depth, measure.width);
  }

  return cells.map((_, i) => {
    const colMap = cellColumnWidths.get(i);
    if (!colMap || colMap.size === 0) return LAYOUT_METRICS.emptyCellMinWidth;
    let total = 0;
    let colCount = 0;
    for (const w of colMap.values()) {
      total += w;
      colCount++;
    }
    // 列间 gap + padding + 边走线预留
    return total
      + (colCount - 1) * LAYOUT_METRICS.intraLayerGap
      + LAYOUT_METRICS.edgeLaneReserved
      + LAYOUT_METRICS.cellPadding * 2;
  });
}

function cellXOffset(cellIndex: number, cellWidths: number[]): number {
  let x = LAYOUT_METRICS.gridLeft;
  for (let i = 0; i < cellIndex; i++) x += cellWidths[i];
  return x;
}

/**
 * 格内 barycenter 交叉最小化（Sugiyama 启发式 + 跨层边 dummy 节点）。
 *
 * 解决问题：
 * 同格同列多节点纵向堆叠，若顺序不当，边会与其他节点的 handle 视觉冲突且边交叉多。
 * 例：a→b→c, d→c，d 与 a 同列（depth 0）。若 d 在 a 上方，d→c 边经过 b 的右 handle，
 * 视觉上像 d→b 连边，且 d→c 与 b→c 重合。
 *
 * 算法：
 * 1. 跨层边（source depth i, target depth j, |i-j|>1）在中间列插入 dummy 节点
 *    （Sugiyama 标准做法，让 barycenter 对跨层边有效）
 * 2. 初始排序：真实节点按 deadline + intraLayerOrder，dummy 排末尾
 * 3. 迭代 6 次：
 *    - top-down：每列按前驱（同格内）的平均 Y 位置（barycenter）排序
 *    - bottom-up：每列按后继（同格内）的平均 Y 位置排序
 * 4. barycenter = 邻居 Y 平均值，让同列节点 Y 顺序与邻居 Y 顺序一致，减少交叉
 *
 * 节点不等高，用实际 Y 位置（非列索引）作为 barycenter 度量。
 * dummy 节点高度 = nodeMinHeight/2，占位让 barycenter 可区分。
 * 只考虑同格内邻居；跨格边的邻居视为无前驱/后继（barycenter 用节点自身 Y）。
 *
 * 返回值包含每个真实节点的 yOffset（含 dummy 占位），layoutGraph 用此 yOffset 设 position，
 * 让 dummy 占 Y 空间但不渲染，保证 b→c 等边在列内避开 dummy（d→c 的虚拟点）位置。
 *
 * @param depthMap 格内 depth → 节点列表
 * @param edges 全图边（用于查前驱/后继，函数内自动过滤同格内）
 * @param measures 节点尺寸（用于算 Y）
 * @returns 优化后的 depth → 节点+yOffset 列表（新顺序，不含 dummy，yOffset 含 dummy 占位）
 */
export interface PositionedTask {
  task: Task;
  yOffset: number;
}

export interface CellLayoutResult {
  /** 每列节点 + yOffset（相对列起点，含 dummy 占位） */
  columns: Map<number, PositionedTask[]>;
  /** 每列总高度（含 dummy 占位，用于居中对齐计算） */
  columnHeights: Map<number, number>;
}

export function minimizeCrossingsInCell(
  depthMap: Map<number, Task[]>,
  edges: DepEdge[],
  measures: Map<string, NodeMeasure>,
): CellLayoutResult {
  // depth 降序：depth 大（前驱方向）在左，depth 小（后继方向）在右
  const sortedDepths = [...depthMap.keys()].sort((a, b) => b - a);

  // 单列或无列，直接返回 deadline + intraLayerOrder 排序，yOffset 累加
  if (sortedDepths.length === 0) return { columns: new Map(), columnHeights: new Map() };
  if (sortedDepths.length === 1) {
    const nodes = [...(depthMap.get(sortedDepths[0]) ?? [])];
    nodes.sort((a, b) => {
      const ta = new Date(a.deadline).getTime();
      const tb = new Date(b.deadline).getTime();
      if (ta !== tb) return ta - tb;
      return (a.intraLayerOrder ?? 0) - (b.intraLayerOrder ?? 0);
    });
    const arr: PositionedTask[] = [];
    let yOffset = 0;
    let totalHeight = 0;
    for (const task of nodes) {
      arr.push({ task, yOffset });
      const h = measures.get(task.id)?.height ?? LAYOUT_METRICS.nodeMinHeight;
      yOffset += h + LAYOUT_METRICS.intraLayerGap;
      totalHeight = yOffset;
    }
    return {
      columns: new Map([[sortedDepths[0], arr]]),
      columnHeights: new Map([[sortedDepths[0], totalHeight]]),
    };
  }

  // 同格内所有节点 id
  const cellTaskIds = new Set<string>();
  for (const nodes of depthMap.values()) {
    for (const n of nodes) cellTaskIds.add(n.id);
  }

  // 同格内边
  const cellEdges = edges.filter(
    (e) => cellTaskIds.has(e.source) && cellTaskIds.has(e.target),
  );

  // task id → depth
  const taskDepth = new Map<string, number>();
  for (const [depth, nodes] of depthMap) {
    for (const n of nodes) taskDepth.set(n.id, depth);
  }

  // 1. 构建列（含 dummy）
  const columns = new Map<number, CellNode[]>();
  for (const [depth, nodes] of depthMap) {
    columns.set(depth, [...nodes]);
  }

  // 为跨层边插入 dummy（在中间列）
  for (const edge of cellEdges) {
    const sd = taskDepth.get(edge.source);
    const td = taskDepth.get(edge.target);
    if (sd === undefined || td === undefined) continue;
    if (Math.abs(td - sd) <= 1) continue; // 相邻层，无需 dummy
    const [start, end] = sd < td ? [sd, td] : [td, sd];
    for (let d = start + 1; d < end; d++) {
      const dummy: DummyNode = {
        id: `dummy:${edge.id}:${d}`,
        isDummy: true,
        edgeId: edge.id,
        height: LAYOUT_METRICS.nodeMinHeight / 2,
      };
      if (!columns.has(d)) columns.set(d, []);
      columns.get(d)!.push(dummy);
    }
  }

  const allDepths = [...columns.keys()].sort((a, b) => b - a);

  // 2. 初始排序：真实节点按 deadline + intraLayerOrder，dummy 排末尾
  for (const depth of allDepths) {
    const col = columns.get(depth)!;
    col.sort((a, b) => {
      const aD = isDummy(a);
      const bD = isDummy(b);
      if (aD && bD) return 0;
      if (aD) return 1;
      if (bD) return -1;
      const ta = new Date(a.deadline).getTime();
      const tb = new Date(b.deadline).getTime();
      if (ta !== tb) return ta - tb;
      return (a.intraLayerOrder ?? 0) - (b.intraLayerOrder ?? 0);
    });
  }

  // 3. 计算 Y 位置（dummy 占位）
  const computeYPositions = (): Map<string, number> => {
    const yPositions = new Map<string, number>();
    for (const depth of allDepths) {
      const col = columns.get(depth)!;
      let yOffset = 0;
      for (const node of col) {
        yPositions.set(node.id, yOffset);
        const h = isDummy(node)
          ? node.height
          : (measures.get(node.id)?.height ?? LAYOUT_METRICS.nodeMinHeight);
        yOffset += h + LAYOUT_METRICS.intraLayerGap;
      }
    }
    return yPositions;
  };

  // 稳定排序辅助：barycenter 相同时保持原顺序
  const stableSort = (col: CellNode[], barycenters: Map<string, number>) => {
    const originalIndex = new Map(col.map((n, idx) => [n.id, idx]));
    col.sort((a, b) => {
      const ba = barycenters.get(a.id) ?? 0;
      const bb = barycenters.get(b.id) ?? 0;
      if (ba !== bb) return ba - bb;
      return (originalIndex.get(a.id) ?? 0) - (originalIndex.get(b.id) ?? 0);
    });
  };

  // 4. barycenter 迭代
  const ITERATIONS = 6;
  for (let iter = 0; iter < ITERATIONS; iter++) {
    const yPositions = computeYPositions();

    // top-down: 按前驱 barycenter
    for (let i = 0; i < allDepths.length; i++) {
      const depth = allDepths[i];
      const col = columns.get(depth)!;
      const barycenters = new Map<string, number>();

      for (const node of col) {
        if (isDummy(node)) {
          // dummy 的前驱 = 关联边的 source
          const edge = cellEdges.find((e) => e.id === node.edgeId);
          const predY = edge ? yPositions.get(edge.source) : undefined;
          barycenters.set(node.id, predY ?? yPositions.get(node.id) ?? 0);
        } else {
          const preds = cellEdges.filter((e) => e.target === node.id).map((e) => e.source);
          const predYs = preds
            .map((pid) => yPositions.get(pid))
            .filter((y): y is number => y !== undefined);
          if (predYs.length > 0) {
            barycenters.set(node.id, predYs.reduce((s, y) => s + y, 0) / predYs.length);
          } else {
            barycenters.set(node.id, yPositions.get(node.id) ?? 0);
          }
        }
      }

      stableSort(col, barycenters);
    }

    // bottom-up: 按后继 barycenter
    for (let i = allDepths.length - 1; i >= 0; i--) {
      const depth = allDepths[i];
      const col = columns.get(depth)!;
      const barycenters = new Map<string, number>();

      for (const node of col) {
        if (isDummy(node)) {
          // dummy 的后继 = 关联边的 target
          const edge = cellEdges.find((e) => e.id === node.edgeId);
          const succY = edge ? yPositions.get(edge.target) : undefined;
          barycenters.set(node.id, succY ?? yPositions.get(node.id) ?? 0);
        } else {
          const succs = cellEdges.filter((e) => e.source === node.id).map((e) => e.target);
          const succYs = succs
            .map((sid) => yPositions.get(sid))
            .filter((y): y is number => y !== undefined);
          if (succYs.length > 0) {
            barycenters.set(node.id, succYs.reduce((s, y) => s + y, 0) / succYs.length);
          } else {
            barycenters.set(node.id, yPositions.get(node.id) ?? 0);
          }
        }
      }

      stableSort(col, barycenters);
    }
  }

  // 5. 最终 Y 位置（含 dummy 占位），返回真实节点 + yOffset + 各列总高度（含 dummy）
  const finalYPositions = computeYPositions();
  const resultColumns = new Map<number, PositionedTask[]>();
  const columnHeights = new Map<number, number>();
  for (const depth of sortedDepths) {
    const col = columns.get(depth) ?? [];
    const arr: PositionedTask[] = [];
    let maxYEnd = 0;
    for (const node of col) {
      const yOffset = finalYPositions.get(node.id) ?? 0;
      if (isDummy(node)) {
        const yEnd = yOffset + node.height;
        if (yEnd > maxYEnd) maxYEnd = yEnd;
      } else {
        arr.push({ task: node, yOffset });
        const h = measures.get(node.id)?.height ?? LAYOUT_METRICS.nodeMinHeight;
        const yEnd = yOffset + h;
        if (yEnd > maxYEnd) maxYEnd = yEnd;
      }
    }
    resultColumns.set(depth, arr);
    columnHeights.set(depth, maxYEnd);
  }
  return { columns: resultColumns, columnHeights };
}

export function layoutGraph(
  tasks: Task[],
  edges: DepEdge[],
  config: GraphConfig,
): LayoutResult {
  const measures = measureNodes(tasks);
  const depths = computeDepths(tasks, edges);

  const origin = getOriginDate(tasks.map((t) => t.deadline));

  const maxCellIndex = tasks.reduce((max, t) => {
    const idx = deadlineToCellIndex(t.deadline, config.granularity, origin);
    return Math.max(max, idx);
  }, 0);
  const cellCount = Math.max(maxCellIndex + 1, 7);
  const cells = buildGridCells(origin, config.granularity, cellCount);
  const cellWidths = computeCellWidths(cells, tasks, measures, config, depths, origin);

  const totalWidth = cellWidths.reduce((s, w) => s + w, 0) + LAYOUT_METRICS.gridLeft;
  const grid: GridGeometry = { cells, cellWidths, totalWidth, rowHeight: LAYOUT_METRICS.rowHeight, granularity: config.granularity };

  const positions = new Map<string, Position>();

  // 按格分桶，格内按 depth 分列
  const cellBuckets = new Map<number, Map<number, Task[]>>();
  for (const t of tasks) {
    const cellIdx = deadlineToCellIndex(t.deadline, config.granularity, origin);
    const depth = depths.get(t.id) ?? 0;
    if (!cellBuckets.has(cellIdx)) cellBuckets.set(cellIdx, new Map());
    const depthMap = cellBuckets.get(cellIdx)!;
    if (!depthMap.has(depth)) depthMap.set(depth, []);
    depthMap.get(depth)!.push(t);
  }

  const measureMap = new Map(measures.map((m) => [m.id, m]));

  for (const [cellIdx, depthMap] of cellBuckets) {
    const cellX = cellXOffset(cellIdx, cellWidths);
    const cellWidth = cellWidths[cellIdx] ?? LAYOUT_METRICS.equalCellWidth;

    // 格内按 depth 分列：depth 大（前驱方向）在最左列，depth 递减向右
    // 每列宽度 = 该 depth 节点最大宽度（等宽模式下用 cell 宽度均分）
    const sortedDepths = [...depthMap.keys()].sort((a, b) => b - a);
    const columnCount = sortedDepths.length;

    // 格内 barycenter 交叉最小化（Sugiyama + dummy 节点）
    // 返回每列节点的优化顺序 + yOffset（含 dummy 占位）+ 各列总高度（含 dummy 占位）
    const { columns: optimizedDepthMap, columnHeights } = minimizeCrossingsInCell(depthMap, edges, measureMap);

    // 等宽模式：列宽 = (cellWidth - padding*2 - gap*(列数-1)) / 列数
    // fitContent 模式：列宽 = 该列节点最大宽度（已在 computeCellWidths 中计入 cell 宽度）
    let columnX = cellX + LAYOUT_METRICS.cellPadding;

    // 居中对齐：各列总高度不同时，短的列垂直居中（而非从顶部对齐）
    // 居中偏移 = (最大列高度 - 本列高度) / 2
    // barycenter 内部用同起点 yOffset 计算（跨列比较近似正确，因交叉数只取决于同列内相对顺序）
    // 居中偏移只影响最终 Y，不影响 barycenter 排序结果
    const baseY = LAYOUT_METRICS.gridTop;
    let maxColumnHeight = 0;
    for (const h of columnHeights.values()) {
      if (h > maxColumnHeight) maxColumnHeight = h;
    }

    for (const depth of sortedDepths) {
      const nodesAtDepth = optimizedDepthMap.get(depth) ?? [];
      // 顺序与 yOffset 已由 minimizeCrossingsInCell 优化（含 dummy 占位），无需再排序或累加

      // 该列宽度
      let columnWidth: number;
      if (config.granularityLayoutMode === 'equal') {
        const availWidth = cellWidth - LAYOUT_METRICS.cellPadding * 2 - LAYOUT_METRICS.intraLayerGap * (columnCount - 1);
        columnWidth = availWidth / columnCount;
      } else {
        // fitContent: 列宽 = 该列节点最大宽度
        columnWidth = 0;
        for (const { task } of nodesAtDepth) {
          const m = measureMap.get(task.id);
          const w = m?.width ?? LAYOUT_METRICS.nodeMinWidth;
          if (w > columnWidth) columnWidth = w;
        }
      }

      // 本列居中偏移：让本列垂直居中于最大列高度
      const thisColumnHeight = columnHeights.get(depth) ?? 0;
      const centerOffset = Math.max(0, (maxColumnHeight - thisColumnHeight) / 2);

      for (const { task, yOffset } of nodesAtDepth) {
        const measure = measureMap.get(task.id);
        const nodeWidth = measure?.width ?? LAYOUT_METRICS.nodeMinWidth;
        // 节点在列内居中
        const x = columnX + (columnWidth - nodeWidth) / 2;
        const y = baseY + centerOffset + yOffset;
        positions.set(task.id, { x, y });
      }

      columnX += columnWidth + LAYOUT_METRICS.intraLayerGap;
    }
  }

  return { positions, grid, depths };
}

export function reflowSubtree(
  rootTaskId: string,
  tasks: Task[],
  edges: DepEdge[],
  config: GraphConfig,
): LayoutResult {
  // MVP 渲染层用全图 layoutGraph（见 EditorCanvas useMemo）保证正确性；
  // 本函数作为局部重排 helper：计算 rootTaskId 的后继闭包作为受影响子集，
  // 返回全图 grid/depths，但 positions 只包含受影响节点，供未来增量渲染接入。
  const { successors } = buildAdjacencyMaps(tasks, edges);
  const full = layoutGraph(tasks, edges, config);

  const affected = new Set<string>([rootTaskId]);
  const queue = [...(successors.get(rootTaskId) ?? [])];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (affected.has(cur)) continue;
    affected.add(cur);
    queue.push(...(successors.get(cur) ?? []));
  }

  const positions = new Map<string, Position>();
  for (const id of affected) {
    const p = full.positions.get(id);
    if (p) positions.set(id, p);
  }
  return { positions, grid: full.grid, depths: full.depths };
}
