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

  // 每格「内容所需宽度」：各列宽之和 + 列间 gap + 左右 padding + 边走线预留
  const contentWidths = cells.map((_, i) => {
    const colMap = cellColumnWidths.get(i);
    if (!colMap || colMap.size === 0) return LAYOUT_METRICS.emptyCellMinWidth;
    let total = 0;
    for (const w of colMap.values()) total += w;
    return total
      + (colMap.size - 1) * LAYOUT_METRICS.intraLayerGap
      + LAYOUT_METRICS.edgeLaneReserved
      + LAYOUT_METRICS.cellPadding * 2;
  });

  // equal：所有格统一取「全图内容所需宽度的最大值」与 equalCellWidth 的较大者。
  // 宽度公式与 fitContent 完全一致（见上），区别只是把最大值应用到每一格，
  // 保证最拥挤的格也能容纳其节点，不再因固定 200 导致列宽小于节点宽度而互相重叠。
  if (config.granularityLayoutMode === 'equal') {
    const equalWidth = Math.max(LAYOUT_METRICS.equalCellWidth, ...contentWidths);
    return cells.map(() => equalWidth);
  }
  return contentWidths;
}

/**
 * 计算格内各 depth 列的最终列宽。
 *
 * - fitContent：列宽 = 该列节点最大宽度。
 * - equal：列宽仍以内容宽度为基准，把「统一格宽 − 内容总宽（含 padding/gap/走线通道）」
 *   的剩余空间均分给各列。这样较空的格不会重新压缩列宽，节点宽度始终 ≤ 列宽。
 */
export function computeColumnWidths(
  columnContentWidths: Map<number, number>,
  cellWidth: number,
  mode: GraphConfig['granularityLayoutMode'],
): Map<number, number> {
  if (mode !== 'equal') return new Map(columnContentWidths);

  const result = new Map<number, number>();
  const widths = [...columnContentWidths.values()];
  if (widths.length === 0) return result;

  let contentTotal = 0;
  for (const w of widths) contentTotal += w;
  const fixed = LAYOUT_METRICS.cellPadding * 2
    + LAYOUT_METRICS.edgeLaneReserved
    + (widths.length - 1) * LAYOUT_METRICS.intraLayerGap;
  const extra = Math.max(0, cellWidth - fixed - contentTotal);
  const extraPerColumn = extra / widths.length;

  for (const [depth, width] of columnContentWidths) {
    result.set(depth, width + extraPerColumn);
  }
  return result;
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
  /** 绝对 Y 坐标（相对列起点 baseY，已含重叠消除，barycenter 驱动） */
  y: number;
}

export interface CellLayoutResult {
  /** 每列节点 + 绝对 Y（相对列起点） */
  columns: Map<number, PositionedTask[]>;
  /** 每列总高度（含 dummy 占位，用于跨列对齐参考） */
  columnHeights: Map<number, number>;
}

export function minimizeCrossingsInCell(
  depthMap: Map<number, Task[]>,
  edges: DepEdge[],
  measures: Map<string, NodeMeasure>,
): CellLayoutResult {
  // depth 降序：depth 大（前驱方向）在左，depth 小（后继方向）在右
  const sortedDepths = [...depthMap.keys()].sort((a, b) => b - a);

  // 单列或无列，直接返回 deadline + intraLayerOrder 排序，y 累加（无重叠消除需求，单列直接累加）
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
    let y = 0;
    let totalHeight = 0;
    for (const task of nodes) {
      arr.push({ task, y });
      const h = measures.get(task.id)?.height ?? LAYOUT_METRICS.nodeMinHeight;
      y += h + LAYOUT_METRICS.intraLayerGap;
      totalHeight = y;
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

  // 4. 锚点列 + barycenter 坐标分配
  // 算法（Sugiyama 锚点变体，防止 barycenter 迭代把所有节点 Y 拉平）：
  //   a. 选最满列（节点最多，并列选 depth 中间）作锚点，锚点列 Y 从 0 累加固定
  //   b. 其他列 desired Y = 邻居 Y 平均（含锚点列固定 Y），坐标分配消除重叠
  //   c. 迭代只调整非锚点列顺序与 Y，锚点列固定防止发散
  //   效果：
  //     - 多分支汇聚（a→b→c, d→c, e→c, f→c）：锚点=b/d/e/f 列，c desired=前驱平均=居中，
  //       d/e/f 分布在 c 周围（不全堆顶部），a desired=后继 b.y=a 靠近 b
  //     - 单链 a→b→c→d：每列单节点，锚点任选，其他列 desired 跟随锚点，全对齐（水平）
  let anchorDepth = allDepths[0];
  let maxCount = 0;
  for (const depth of allDepths) {
    const count = columns.get(depth)!.length;
    if (count > maxCount) {
      maxCount = count;
      anchorDepth = depth;
    }
  }
  // 锚点列 Y 固定（从 0 累加，按当前顺序）
  const anchorY = new Map<string, number>();
  {
    const col = columns.get(anchorDepth)!;
    let y = 0;
    for (const node of col) {
      anchorY.set(node.id, y);
      const h = isDummy(node)
        ? node.height
        : (measures.get(node.id)?.height ?? LAYOUT_METRICS.nodeMinHeight);
      y += h + LAYOUT_METRICS.intraLayerGap;
    }
  }

  // 初始 currentY：锚点列用固定 Y，其他列从 0 累加
  let currentY = computeYPositions();
  for (const [id, y] of anchorY) currentY.set(id, y);

  const ITERATIONS = 6;
  for (let iter = 0; iter < ITERATIONS; iter++) {
    // top-down: 按前驱 barycenter 排序（锚点列跳过）
    for (let i = 0; i < allDepths.length; i++) {
      const depth = allDepths[i];
      if (depth === anchorDepth) continue;
      const col = columns.get(depth)!;
      const barycenters = computeBarycenters(col, cellEdges, currentY, 'down');
      stableSort(col, barycenters);
    }
    // bottom-up: 按后继 barycenter 排序（锚点列跳过）
    for (let i = allDepths.length - 1; i >= 0; i--) {
      const depth = allDepths[i];
      if (depth === anchorDepth) continue;
      const col = columns.get(depth)!;
      const barycenters = computeBarycenters(col, cellEdges, currentY, 'up');
      stableSort(col, barycenters);
    }
    // 算 desiredY（前驱 barycenter + 后继 barycenter 平均，平衡前后驱对齐）
    const desiredY = new Map<string, number>();
    for (const depth of allDepths) {
      if (depth === anchorDepth) continue;
      const col = columns.get(depth)!;
      const bcDown = computeBarycenters(col, cellEdges, currentY, 'down');
      const bcUp = computeBarycenters(col, cellEdges, currentY, 'up');
      for (const node of col) {
        const d = bcDown.get(node.id) ?? 0;
        const u = bcUp.get(node.id) ?? 0;
        desiredY.set(node.id, (d + u) / 2);
      }
    }
    // 坐标分配：锚点列固定，其他列按 desiredY 消除重叠
    currentY = assignCoordinatesAnchored(
      columns, allDepths, desiredY, measures, anchorDepth, anchorY,
    );
  }

  // 5. 最终 Y 位置（锚点列固定 + 其他列 barycenter 对齐）
  const resultColumns = new Map<number, PositionedTask[]>();
  const columnHeights = new Map<number, number>();
  for (const depth of sortedDepths) {
    const col = columns.get(depth) ?? [];
    const arr: PositionedTask[] = [];
    let maxYEnd = 0;
    for (const node of col) {
      const y = currentY.get(node.id) ?? 0;
      if (isDummy(node)) {
        const yEnd = y + node.height;
        if (yEnd > maxYEnd) maxYEnd = yEnd;
      } else {
        arr.push({ task: node, y });
        const h = measures.get(node.id)?.height ?? LAYOUT_METRICS.nodeMinHeight;
        const yEnd = y + h;
        if (yEnd > maxYEnd) maxYEnd = yEnd;
      }
    }
    resultColumns.set(depth, arr);
    columnHeights.set(depth, maxYEnd);
  }
  return { columns: resultColumns, columnHeights };
}

/**
 * 计算每节点的 barycenter（邻居 Y 平均值）。
 * direction='down'：用前驱 Y（top-down，从源到汇）
 * direction='up'：用后继 Y（bottom-up，从汇到源）
 * 无邻居的节点用自身 Y。
 */
function computeBarycenters(
  col: CellNode[],
  cellEdges: DepEdge[],
  currentY: Map<string, number>,
  direction: 'down' | 'up',
): Map<string, number> {
  const barycenters = new Map<string, number>();
  for (const node of col) {
    let neighborIds: string[];
    if (isDummy(node)) {
      const edge = cellEdges.find((e) => e.id === node.edgeId);
      neighborIds = edge
        ? [direction === 'down' ? edge.source : edge.target]
        : [];
    } else {
      neighborIds = direction === 'down'
        ? cellEdges.filter((e) => e.target === node.id).map((e) => e.source)
        : cellEdges.filter((e) => e.source === node.id).map((e) => e.target);
    }
    const neighborYs = neighborIds
      .map((id) => currentY.get(id))
      .filter((y): y is number => y !== undefined);
    if (neighborYs.length > 0) {
      barycenters.set(node.id, neighborYs.reduce((s, y) => s + y, 0) / neighborYs.length);
    } else {
      barycenters.set(node.id, currentY.get(node.id) ?? 0);
    }
  }
  return barycenters;
}

/**
 * 坐标分配（锚点版）：锚点列直接用固定 Y，其他列按 desired Y 排序 + 消除重叠。
 * 每节点 desired Y = currentY 中的值（上一轮 barycenter 计算的邻居 Y 平均）。
 * 非锚点列处理：
 *   1. 按 desired Y 升序排序
 *   2. 从上到下：每节点 Y = max(desired Y, 上一节点底部 + gap)
 *   3. 从下到上：若节点上方有空间，上移靠近 desired Y（不超过 desired，不与上方重叠）
 *   4. 归一化：首节点 Y < 0 时整列下移
 * 锚点列固定防止 barycenter 迭代发散（所有节点 Y 互相拉平到顶部）。
 */
function assignCoordinatesAnchored(
  columns: Map<number, CellNode[]>,
  allDepths: number[],
  desiredY: Map<string, number>,
  measures: Map<string, NodeMeasure>,
  anchorDepth: number,
  anchorY: Map<string, number>,
): Map<string, number> {
  const result = new Map<string, number>();
  for (const depth of allDepths) {
    const col = [...(columns.get(depth) ?? [])];

    // 锚点列直接用固定 Y
    if (depth === anchorDepth) {
      for (const node of col) {
        result.set(node.id, anchorY.get(node.id) ?? 0);
      }
      continue;
    }

    col.sort((a, b) => (desiredY.get(a.id) ?? 0) - (desiredY.get(b.id) ?? 0));

    const nodeHeight = (node: CellNode) =>
      isDummy(node)
        ? node.height
        : (measures.get(node.id)?.height ?? LAYOUT_METRICS.nodeMinHeight);

    // 第一遍：从上到下，Y = max(desired, prevBottom + gap)
    const assigned: { id: string; y: number; h: number }[] = [];
    let prevBottom = -Infinity;
    for (const node of col) {
      const dy = desiredY.get(node.id) ?? 0;
      const h = nodeHeight(node);
      const y = Math.max(dy, prevBottom + LAYOUT_METRICS.intraLayerGap);
      assigned.push({ id: node.id, y, h });
      prevBottom = y + h;
    }

    // 第二遍：从下到上，若上方有空间则上移靠近 desired（但不超过 desired，不与上方重叠）
    for (let i = assigned.length - 2; i >= 0; i--) {
      const cur = assigned[i];
      const dy = desiredY.get(cur.id) ?? 0;
      const upperBound = i > 0
        ? assigned[i - 1].y + assigned[i - 1].h + LAYOUT_METRICS.intraLayerGap
        : -Infinity;
      const lowerFromNext = assigned[i + 1].y - cur.h - LAYOUT_METRICS.intraLayerGap;
      const targetY = Math.min(dy, lowerFromNext);
      if (targetY >= upperBound) {
        cur.y = targetY;
      }
    }

    // 归一化：首节点 Y < 0 时整列下移到 0
    if (assigned.length > 0 && assigned[0].y < 0) {
      const offset = -assigned[0].y;
      for (const a of assigned) a.y += offset;
    }

    for (const a of assigned) result.set(a.id, a.y);
  }
  return result;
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
    // 每列宽度 = 该 depth 节点最大宽度（equal 模式在此基础上均分剩余空间，见 computeColumnWidths）
    const sortedDepths = [...depthMap.keys()].sort((a, b) => b - a);

    // 格内 barycenter 交叉最小化 + 坐标分配（Sugiyama + dummy 节点）
    // 返回每列节点的优化顺序 + 绝对 Y（barycenter 驱动，含 dummy 占位）
    const { columns: optimizedDepthMap } = minimizeCrossingsInCell(depthMap, edges, measureMap);

    // 先按内容算出各列宽度，再按模式分配最终列宽：
    // - fitContent：列宽 = 该列节点最大宽度（已在 computeCellWidths 中计入 cell 宽度）
    // - equal：内容宽度 + 均分的剩余空间（格宽为全图统一值，保证列宽不小于节点宽度）
    const columnContentWidths = new Map<number, number>();
    for (const depth of sortedDepths) {
      let maxWidth = 0;
      for (const { task } of optimizedDepthMap.get(depth) ?? []) {
        const w = measureMap.get(task.id)?.width ?? LAYOUT_METRICS.nodeMinWidth;
        if (w > maxWidth) maxWidth = w;
      }
      columnContentWidths.set(depth, maxWidth);
    }
    const columnWidths = computeColumnWidths(
      columnContentWidths,
      cellWidth,
      config.granularityLayoutMode,
    );

    let columnX = cellX + LAYOUT_METRICS.cellPadding;

    // 居中对齐在 minimizeCrossingsInCell 内完成（各列整体居中 + barycenter 相对位置保留）
    // layoutGraph 只加 baseY（grid 顶部偏移）
    const baseY = LAYOUT_METRICS.gridTop;

    for (const depth of sortedDepths) {
      const nodesAtDepth = optimizedDepthMap.get(depth) ?? [];
      // 顺序与 y 已由 minimizeCrossingsInCell 坐标分配决定（barycenter 驱动，含 dummy 占位）
      const columnWidth = columnWidths.get(depth) ?? LAYOUT_METRICS.nodeMinWidth;

      for (const { task, y } of nodesAtDepth) {
        const measure = measureMap.get(task.id);
        const nodeWidth = measure?.width ?? LAYOUT_METRICS.nodeMinWidth;
        // 节点在列内水平居中
        const x = columnX + (columnWidth - nodeWidth) / 2;
        positions.set(task.id, { x, y: baseY + y });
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
