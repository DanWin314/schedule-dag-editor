import type { Task, DepEdge, ColorMode } from '../types';
import { getPredecessorClosure, getInDegree } from '../layout/depth';

export type ColorClass =
  | 'color-done'
  | 'color-doing'
  | 'color-todo'
  | 'color-focus-chain'
  | 'color-dimmed'
  | 'color-complexity';

const TYPE_COLOR_PALETTE = [
  'type-0', 'type-1', 'type-2', 'type-3', 'type-4', 'type-5', 'type-6', 'type-7',
];

export function hashTypeToPalette(type: string): string {
  let hash = 0;
  for (let i = 0; i < type.length; i++) {
    hash = ((hash << 5) - hash + type.charCodeAt(i)) | 0;
  }
  return TYPE_COLOR_PALETTE[Math.abs(hash) % TYPE_COLOR_PALETTE.length];
}

export interface ColoringResult {
  classes: Map<string, string[]>;
  effectiveMode: ColorMode;
}

export function computeColors(
  tasks: Task[],
  edges: DepEdge[],
  mode: ColorMode,
  focusId: string | null,
): ColoringResult {
  if (mode === 'dependency' && !focusId) {
    return computeComplexity(tasks, edges);
  }

  const classes = new Map<string, string[]>();

  switch (mode) {
    case 'progress':
      for (const t of tasks) {
        classes.set(t.id, [progressClass(t.status)]);
      }
      return { classes, effectiveMode: 'progress' };

    case 'dependency': {
      const chain = focusId ? getPredecessorClosure(focusId, tasks, edges) : new Set<string>();
      for (const t of tasks) {
        if (t.id === focusId) {
          classes.set(t.id, ['color-focus-chain', 'color-focus']);
        } else if (chain.has(t.id)) {
          classes.set(t.id, ['color-focus-chain']);
        } else {
          classes.set(t.id, ['color-dimmed']);
        }
      }
      return { classes, effectiveMode: 'dependency' };
    }

    case 'type':
      for (const t of tasks) {
        classes.set(t.id, [hashTypeToPalette(t.type)]);
      }
      return { classes, effectiveMode: 'type' };

    case 'complexity':
      return computeComplexity(tasks, edges);
  }
}

function progressClass(status: Task['status']): ColorClass {
  switch (status) {
    case 'done': return 'color-done';
    case 'doing': return 'color-doing';
    case 'todo': return 'color-todo';
  }
}

function computeComplexity(tasks: Task[], edges: DepEdge[]): ColoringResult {
  const classes = new Map<string, string[]>();
  let maxPredCount = 0;
  const counts = new Map<string, number>();
  for (const t of tasks) {
    const c = getInDegree(t.id, edges);
    counts.set(t.id, c);
    if (c > maxPredCount) maxPredCount = c;
  }
  for (const t of tasks) {
    const c = counts.get(t.id) ?? 0;
    const level = maxPredCount > 0 ? c / maxPredCount : 0;
    const tier = Math.min(4, Math.floor(level * 5));
    classes.set(t.id, ['color-complexity', `complexity-${tier}`]);
  }
  return { classes, effectiveMode: 'complexity' };
}
