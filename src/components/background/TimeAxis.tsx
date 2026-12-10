import { memo } from 'react';
import { useViewport, useStore } from '@xyflow/react';
import type { GridGeometry, GranularityKind } from '../../types';
import { LAYOUT_METRICS } from '../../types';
import { getGranularityStart, advanceCellStart, getCellLabel } from '../../time/granularity';

interface TimeAxisProps {
  grid: GridGeometry;
  granularity: GranularityKind;
}

/**
 * 时间轴：参考线风格。
 * - 竖线层：随 viewport 完全变换（x/y/zoom），覆盖整个可见画布的等距竖线，竖向撑满视口（无限长感）。
 * - 文字层：X 随横向 viewport 平移（按屏幕坐标计算）、Y 固定画布顶部、不随 zoom 缩放。
 */
export const TimeAxis = memo(function TimeAxis({ grid, granularity }: TimeAxisProps) {
  const { x, y, zoom } = useViewport();
  const { width, height } = useStore(
    (s) => ({ width: s.width, height: s.height }),
    (a, b) => a.width === b.width && a.height === b.height,
  );

  // 可见 flow 坐标范围
  const visLeft = -x / zoom;
  const visRight = (width - x) / zoom;
  const visTop = -y / zoom;
  const visBottom = (height - y) / zoom;
  const lineTopY = visTop - 200;
  const lineBottomY = visBottom + 200;

  const { cells, cellWidths } = grid;
  const baseX = LAYOUT_METRICS.gridLeft;

  // 找到第一个可见 cell 索引（含向前补 1 个 cell）
  let accX = baseX;
  let startIdx = 0;
  for (let i = 0; i < cellWidths.length; i++) {
    if (accX + cellWidths[i] > visLeft) {
      startIdx = i;
      break;
    }
    accX += cellWidths[i];
  }
  startIdx = Math.max(0, startIdx - 1);
  // 重新累加到 startIdx
  accX = baseX;
  for (let i = 0; i < startIdx; i++) accX += cellWidths[i];

  // 竖线：从 startIdx 向右画到 visRight
  const lines: React.ReactElement[] = [];
  let curX = accX;
  for (let i = startIdx; i < cellWidths.length && curX <= visRight; i++) {
    lines.push(
      <line
        key={`l-${i}`}
        x1={curX}
        y1={lineTopY}
        x2={curX}
        y2={lineBottomY}
        className="time-axis-line"
        // SVG presentation attribute 作为 html-to-image 截图 fallback：
        // 截图时克隆 DOM 的 :root CSS 变量可能丢失，class 的 stroke:var(--color-axis-line) 失效，
        // attribute 优先级低于 class（正常渲染仍用 class），但 cloneNode 保留 attribute，截图时兜底。
        stroke="#e8e8e8"
        strokeWidth={1}
      />,
    );
    curX += cellWidths[i];
  }
  // 向右扩展（cellWidths 用完但未覆盖 visRight）：用最后一个 cell 宽度继续
  const extRightWidth = cellWidths.length > 0 ? cellWidths[cellWidths.length - 1] : LAYOUT_METRICS.equalCellWidth;
  let extIdx = cellWidths.length;
  while (curX <= visRight) {
    lines.push(
      <line
        key={`l-r-${extIdx}`}
        x1={curX}
        y1={lineTopY}
        x2={curX}
        y2={lineBottomY}
        className="time-axis-line"
        stroke="#e8e8e8"
        strokeWidth={1}
      />,
    );
    curX += extRightWidth;
    extIdx++;
  }
  // 向左扩展（startIdx 已是 0 但 visLeft 更左）：用第一个 cell 宽度继续
  let extLeftIdx = -1;
  let curLeftX = accX - (cellWidths[0] ?? LAYOUT_METRICS.equalCellWidth);
  while (curLeftX > visLeft) {
    lines.push(
      <line
        key={`l-l-${extLeftIdx}`}
        x1={curLeftX}
        y1={lineTopY}
        x2={curLeftX}
        y2={lineBottomY}
        className="time-axis-line"
        stroke="#e8e8e8"
        strokeWidth={1}
      />,
    );
    curLeftX -= cellWidths[0] ?? LAYOUT_METRICS.equalCellWidth;
    extLeftIdx--;
  }

  // 文字 label：X 随横向 viewport 平移（屏幕坐标 = x + flowX*zoom），Y 固定画布顶部
  const labelY = LAYOUT_METRICS.gridTop - 12;
  const labels: React.ReactElement[] = [];

  // 起点 cell 的日期：startIdx < cells.length 用 cells[startIdx]，否则从 cells 末尾推进
  let dateCursor: Date;
  if (startIdx < cells.length) {
    dateCursor = new Date(cells[startIdx].start);
  } else {
    dateCursor = cells.length > 0
      ? advanceCellStart(cells[cells.length - 1].start, granularity)
      : getGranularityStart(new Date(), granularity);
    for (let i = cells.length; i < startIdx; i++) {
      dateCursor = advanceCellStart(dateCursor, granularity);
    }
  }

  // 主区 + 向右扩展 label
  let labelX = accX;
  let iCursor = startIdx;
  while (labelX <= visRight) {
    const w = iCursor < cellWidths.length ? cellWidths[iCursor] : extRightWidth;
    const label = iCursor < cells.length ? cells[iCursor].label : getCellLabel(dateCursor, granularity);
    const screenX = x + (labelX + w / 2) * zoom;
    labels.push(
      <text
        key={`t-${iCursor}`}
        x={screenX}
        y={labelY}
        textAnchor="middle"
        className="time-axis-label"
        // SVG presentation attribute 作为 html-to-image 截图 fallback（见 lines 注释）
        fill="#8c8c8c"
        fontSize={11}
        style={{ fontFamily: 'inherit' }}
      >
        {label}
      </text>,
    );
    labelX += w;
    dateCursor = advanceCellStart(dateCursor, granularity);
    iCursor++;
  }

  // 向左扩展 label
  if (startIdx === 0 && cellWidths.length > 0) {
    const w0 = cellWidths[0];
    let leftX = baseX - w0;
    let leftDate = getGranularityStart(new Date(cells[0].start.getTime() - 1), granularity);
    let li = -1;
    while (leftX > visLeft) {
      const screenX = x + (leftX + w0 / 2) * zoom;
      labels.push(
        <text
          key={`t-l-${li}`}
          x={screenX}
          y={labelY}
          textAnchor="middle"
          className="time-axis-label"
          fill="#8c8c8c"
          fontSize={11}
          style={{ fontFamily: 'inherit' }}
        >
          {getCellLabel(leftDate, granularity)}
        </text>,
      );
      leftX -= w0;
      leftDate = getGranularityStart(new Date(leftDate.getTime() - 1), granularity);
      li--;
    }
  }

  return (
    <>
      {/* 竖线层：随 viewport 完全变换（与节点/边同步平移缩放） */}
      <svg
        className="time-axis-grid"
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
        {lines}
      </svg>
      {/* 文字层：不应用 viewport transform（X 已按屏幕坐标计算，Y 固定顶部，不随 zoom 缩放） */}
      <svg
        className="time-axis-grid time-axis-labels"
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
        {labels}
      </svg>
    </>
  );
});
