import { memo } from 'react';
import { getBezierPath, type EdgeProps } from '@xyflow/react';
import type { Task } from '../../types';

export interface DepEdgeData extends Record<string, unknown> {
  sourceTask?: Task;
  targetTask?: Task;
  isSelected?: boolean;
}

export const DepEdge = memo(function DepEdge(props: EdgeProps) {
  const {
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    markerEnd,
    selected,
  } = props;

  const [edgePath] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  // 选中态：粗线 + 蓝色；普通态：细灰线
  const stroke = selected ? '#1890ff' : '#bfbfbf';
  const strokeWidth = selected ? 3 : 2;

  return (
    <>
      {/* 透明粗线作为点击 hit area（扩大可点击范围） */}
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={16}
        style={{ cursor: 'pointer' }}
      />
      <path
        id={id}
        d={edgePath}
        fill="none"
        stroke={stroke}
        strokeWidth={strokeWidth}
        markerEnd={markerEnd}
        style={{ pointerEvents: 'none', cursor: 'pointer' }}
        className={selected ? 'dep-edge--selected' : ''}
      />
    </>
  );
});
