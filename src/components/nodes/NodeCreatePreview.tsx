import { memo, useMemo } from 'react';
import { useConnection, useViewport, useStore } from '@xyflow/react';
import type { GridGeometry, GraphConfig, Task, DepEdge } from '../../types';
import { LAYOUT_METRICS } from '../../types';
import { flowXToCellIndex, cellIndexToDeadline } from '../../layout/coordConvert';
import { getGranularityStart, getCellLabel } from '../../time/granularity';
import { computeDepths } from '../../layout/depth';
import { measureNodes } from '../../layout/position';

interface NodeCreatePreviewProps {
  grid: GridGeometry;
  config: GraphConfig;
  tasks: Task[];
  edges: DepEdge[];
}

/**
 * 拖出创建节点时的临时预览框。
 * 拖动连接期间（useConnection inProgress），根据鼠标位置算出松手会落入的 cell，
 * 在该 cell 内显示一个虚线预览框，标识节点会被创建在哪个粒度格。
 *
 * 预览框宽度跟随「如果这个节点放入当前粒度」的对应宽度：
 * - equal 模式：列宽 = (cellWidth - padding*2 - gap*(列数-1))/列数，列数 = 该 cell 已有 depth 数 + 1（预览节点作为父的前驱，depth = 父depth+1，若该 depth 已存在则同列堆叠不新增列）
 * - fitContent 模式：列宽 = 预览节点自身宽度（用 placeholder "新节点" 估算）
 */
export const NodeCreatePreview = memo(function NodeCreatePreview({
  grid,
  config,
  tasks,
  edges,
}: NodeCreatePreviewProps) {
  const connection = useConnection();
  const { x, y, zoom } = useViewport();
  const { width } = useStore(
    (s) => ({ width: s.width }),
    (a, b) => a.width === b.width,
  );

  // connection.to 是 renderer 坐标，转 flow 坐标
  const preview = useMemo(() => {
    if (!connection?.inProgress || !connection.fromNode || !connection.to) return null;

    const toRendererX = connection.to.x;
    const toRendererY = connection.to.y;
    const flowX = (toRendererX - x) / zoom;
    const flowY = (toRendererY - y) / zoom;
    const cellIndex = flowXToCellIndex(flowX, grid);

    // 算 cell 起始 X（支持越界外推：负索引在 gridLeft 左侧，超长索引在 totalWidth 右侧）
    const firstW = grid.cellWidths[0] ?? LAYOUT_METRICS.equalCellWidth;
    const lastW = grid.cellWidths.length > 0 ? grid.cellWidths[grid.cellWidths.length - 1] : LAYOUT_METRICS.equalCellWidth;
    let cellX: number;
    let cellWidth: number;
    if (cellIndex < 0) {
      cellX = LAYOUT_METRICS.gridLeft + cellIndex * firstW;
      cellWidth = firstW;
    } else if (cellIndex < grid.cellWidths.length) {
      cellX = LAYOUT_METRICS.gridLeft;
      for (let i = 0; i < cellIndex; i++) cellX += grid.cellWidths[i];
      cellWidth = grid.cellWidths[cellIndex];
    } else {
      cellX = LAYOUT_METRICS.gridLeft + grid.cellWidths.reduce((s, w) => s + w, 0)
        + (cellIndex - grid.cellWidths.length) * lastW;
      cellWidth = lastW;
    }

    // 父节点 depth（来自 fromNode.data，但 React Flow fromNode 是 InternalNode，data 可能不含 depth）
    // 通过 layout depths 反查：用 tasks + edges 重算 depths（预览组件接受 tasks/edges）
    const depths = computeDepths(tasks, edges);
    const parentId = connection.fromNode.id;
    const parentDepth = depths.get(parentId) ?? 0;
    const newDepth = parentDepth + 1;

    // 该 cell 内已有 depths 集合
    const cellDepths = new Set<number>();
    for (const t of tasks) {
      // 用 cellIndex 反查（deadline → cellIndex 要用 grid cells，这里用近似：遍历 grid.cells 找 t.deadline 落在哪个 cell）
      const tCell = findCellIndexByDeadline(t.deadline, grid);
      if (tCell === cellIndex) {
        cellDepths.add(depths.get(t.id) ?? 0);
      }
    }

    // 预览节点 depth 是否已在 cell 内
    const depthExists = cellDepths.has(newDepth);
    // depth 降序：depth 大（前驱方向）在左，depth 小（后继方向）在右
    const sortedDepths = [...cellDepths].sort((a, b) => b - a);
    // 预览节点所在列序号：已有 depths 中 > newDepth 的数量（depth 大在左，列序号从左起算）
    let columnIndex = 0;
    for (const d of sortedDepths) {
      if (d > newDepth) columnIndex++;
      else break;
    }
    // 如果 newDepth 已存在，列序号就是它在 sortedDepths（降序）中的位置
    if (depthExists) {
      columnIndex = sortedDepths.indexOf(newDepth);
    }

    // 列数：已有 depths 数 + (新 depth 不存在则 +1)
    const columnCount = depthExists ? sortedDepths.length : sortedDepths.length + 1;

    // 列宽
    let columnWidth: number;
    if (config.granularityLayoutMode === 'equal') {
      const availWidth = cellWidth - LAYOUT_METRICS.cellPadding * 2 - LAYOUT_METRICS.intraLayerGap * (columnCount - 1);
      columnWidth = availWidth / columnCount;
    } else {
      // fitContent: 列宽 = 预览节点自身宽度（用 placeholder "新节点" 估算）
      const placeholderMeasure = measureNodes([{ id: '__preview__', content: '新节点', type: '', deadline: '', status: 'todo' }])[0];
      columnWidth = placeholderMeasure.width;
    }

    // 预览节点在 cell 内的 X：列起始 = cellX + padding + columnIndex * (列宽 + gap)
    const nodeX = cellX + LAYOUT_METRICS.cellPadding + columnIndex * (columnWidth + LAYOUT_METRICS.intraLayerGap);
    // 节点居中于列
    const placeholderWidth = config.granularityLayoutMode === 'equal'
      ? Math.min(columnWidth, LAYOUT_METRICS.nodeMinWidth)
      : columnWidth;
    const nodeCenteredX = nodeX + (columnWidth - placeholderWidth) / 2;

    // 预览节点 Y：同格 baseY（同格不分 Y 行）
    const nodeY = LAYOUT_METRICS.gridTop;

    // 该 cell 的 label（用于预览框上显示）：越界 cell 用外推的 deadline + getCellLabel 生成
    const cellDeadline = cellIndexToDeadline(cellIndex, grid);
    const cellLabel = (cellIndex >= 0 && cellIndex < grid.cells.length)
      ? (grid.cells[cellIndex]?.label ?? '')
      : getCellLabel(new Date(cellDeadline), config.granularity);

    // 判断预览节点 ddl 是否会落在父同格（拖到格 ddl >= 父ddl 时落父同格起始）
    // 这里只用于视觉提示，不影响预览框位置（预览框始终显示在拖到的 cell）
    void flowY;

    return {
      nodeX: nodeCenteredX,
      nodeY,
      nodeWidth: placeholderWidth,
      nodeHeight: LAYOUT_METRICS.nodeMinHeight,
      cellLabel,
      cellDeadline,
      flowX,
      cellIndex,
    };
  }, [connection, x, zoom, grid, tasks, edges, config]);

  // 只在可见区域内渲染提示文字（文字层不随 viewport 变换）
  const labelScreenX = preview ? x + (preview.nodeX + preview.nodeWidth / 2) * zoom : 0;
  const labelScreenY = preview ? LAYOUT_METRICS.gridTop - 12 : 0;
  // 预览框在可见范围内才显示
  const inView = preview
    ? preview.nodeX * zoom + x > -100
    && preview.nodeX * zoom + x < width + 100
    : false;

  if (!preview || !inView) return null;

  return (
    <>
      {/* 预览节点框：随 viewport 变换（与节点/边同步） */}
      <svg
        className="node-create-preview"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          transform: `translate(${x}px, ${y}px) scale(${zoom})`,
          transformOrigin: '0 0',
          overflow: 'visible',
        }}
      >
        <rect
          x={preview.nodeX}
          y={preview.nodeY}
          width={preview.nodeWidth}
          height={preview.nodeHeight}
          rx={4}
          className="node-create-preview-rect"
        />
        <text
          x={preview.nodeX + preview.nodeWidth / 2}
          y={preview.nodeY + preview.nodeHeight / 2 + 5}
          textAnchor="middle"
          className="node-create-preview-text"
        >
          新节点
        </text>
      </svg>
      {/* 预览 label（固定顶部，不随纵向 viewport 移动） */}
      <svg
        className="node-create-preview-label"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: LAYOUT_METRICS.gridTop,
          pointerEvents: 'none',
          overflow: 'visible',
        }}
      >
        <text
          x={labelScreenX}
          y={labelScreenY}
          textAnchor="middle"
          className="node-create-preview-label-text"
        >
          {preview.cellLabel}
        </text>
      </svg>
    </>
  );
});

// 辅助：通过 deadline 找 cell index（与 coordConvert.findCellIndexByDeadline 重复，避免循环依赖这里内联）
function findCellIndexByDeadline(deadline: string, grid: GridGeometry): number {
  const t = new Date(deadline).getTime();
  for (let i = 0; i < grid.cells.length; i++) {
    const cell = grid.cells[i];
    if (t >= cell.start.getTime() && t < cell.end.getTime()) return i;
  }
  return 0;
}

// 标记未使用的 import（getGranularityStart 在当前实现中未直接使用，保留供后续扩展）
void getGranularityStart;
