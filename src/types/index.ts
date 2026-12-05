export type TaskStatus = 'todo' | 'doing' | 'done';

export type GranularityKind = '3h' | 'day' | 'week';

export type ColorMode = 'progress' | 'dependency' | 'type' | 'complexity';

export type GranularityLayoutMode = 'equal' | 'fitContent';

export interface Task {
  id: string;
  content: string;
  type: string;
  deadline: string;
  status: TaskStatus;
  intraLayerOrder?: number;
}

export interface DepEdge {
  id: string;
  source: string;
  target: string;
}

export interface GraphConfig {
  granularity: GranularityKind;
  granularityLayoutMode: GranularityLayoutMode;
  colorMode: ColorMode;
}

export interface GroupTemplateNode {
  id: string;
  content: string;
  type: string;
  deadlineOffsetMs: number;
}

export interface GroupTemplateEdge {
  from: string;
  to: string;
}

export interface GroupTemplate {
  id: string;
  name: string;
  nodes: GroupTemplateNode[];
  edges: GroupTemplateEdge[];
}

export interface GridCell {
  index: number;
  start: Date;
  end: Date;
  label: string;
}

export interface Position {
  x: number;
  y: number;
}

export interface GridGeometry {
  cells: GridCell[];
  cellWidths: number[];
  totalWidth: number;
  rowHeight: number;
  granularity: GranularityKind;
}

export interface LayoutResult {
  positions: Map<string, Position>;
  grid: GridGeometry;
  depths: Map<string, number>;
}

export const DEFAULT_TASK_TYPE = 'default';

export const LAYOUT_METRICS = {
  rowHeight: 72,
  nodeMinWidth: 120,
  nodeMinHeight: 48,
  edgeLaneReserved: 48,
  emptyCellMinWidth: 80,
  cellPadding: 16,
  intraLayerGap: 40,
  equalCellWidth: 200,
  gridLeft: 40,
  gridTop: 60,
} as const;

export const GRANULARITY_3H_SLOTS = [
  { startHour: 9, endHour: 12, label: '上午' },
  { startHour: 14, endHour: 17, label: '下午' },
  { startHour: 18, endHour: 21, label: '晚上' },
] as const;

export const WEEK_STARTS_ON = 1 as const;
