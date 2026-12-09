import { describe, it, expect } from 'vitest';
import { computeDepths, getSuccessorClosure, getPredecessorClosure, buildAdjacencyMaps } from './depth';
import { layoutGraph, measureNodes, reflowSubtree, minimizeCrossingsInCell } from './position';
import type { Task, DepEdge, GraphConfig } from '../types';
import { deadlineToCellIndex } from '../time/granularity';

function makeTask(id: string, deadline: string, content = 't'): Task {
  return { id, deadline, content, type: 'default', status: 'todo' };
}
function makeEdge(id: string, source: string, target: string): DepEdge {
  return { id, source, target };
}
const CONFIG: GraphConfig = { granularity: 'day', granularityLayoutMode: 'equal', colorMode: 'progress' };

describe('computeDepths', () => {
  // depth = 最长后继路径长度（叶子=0，前驱递增）
  it('单链 a->b->c 深度 c=0,b=1,a=2', () => {
    const tasks = [makeTask('a', '2026-01-01'), makeTask('b', '2026-01-02'), makeTask('c', '2026-01-03')];
    const edges = [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')];
    const depths = computeDepths(tasks, edges);
    expect(depths.get('a')).toBe(2);
    expect(depths.get('b')).toBe(1);
    expect(depths.get('c')).toBe(0);
  });

  it('分叉 a->b, a->c 深度 b=c=0,a=1', () => {
    const tasks = [makeTask('a', '2026-01-01'), makeTask('b', '2026-01-02'), makeTask('c', '2026-01-02')];
    const edges = [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'a', 'c')];
    const depths = computeDepths(tasks, edges);
    expect(depths.get('a')).toBe(1);
    expect(depths.get('b')).toBe(0);
    expect(depths.get('c')).toBe(0);
  });

  it('汇聚 a->c, b->c 取最长路径 c=0', () => {
    const tasks = [makeTask('a', '2026-01-01'), makeTask('b', '2026-01-01'), makeTask('c', '2026-01-02')];
    const edges = [makeEdge('e1', 'a', 'c'), makeEdge('e2', 'b', 'c')];
    const depths = computeDepths(tasks, edges);
    expect(depths.get('c')).toBe(0);
  });

  it('多前驱跨层 a->b->c, a->c 取最长 a=2', () => {
    const tasks = [makeTask('a', '2026-01-01'), makeTask('b', '2026-01-02'), makeTask('c', '2026-01-03')];
    const edges = [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c'), makeEdge('e3', 'a', 'c')];
    const depths = computeDepths(tasks, edges);
    expect(depths.get('a')).toBe(2);
  });

  it('环不影响深度计算（防死循环）', () => {
    const tasks = [makeTask('a', '2026-01-01'), makeTask('b', '2026-01-02')];
    const edges = [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'a')];
    const depths = computeDepths(tasks, edges);
    expect(depths.get('a')).toBeGreaterThanOrEqual(0);
    expect(depths.get('b')).toBeGreaterThanOrEqual(0);
  });
});

describe('closure', () => {
  it('后继闭包', () => {
    const tasks = [makeTask('a', '2026-01-01'), makeTask('b', '2026-01-02'), makeTask('c', '2026-01-03')];
    const edges = [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')];
    expect(getSuccessorClosure('a', tasks, edges)).toEqual(new Set(['b', 'c']));
    expect(getSuccessorClosure('c', tasks, edges)).toEqual(new Set());
  });

  it('前驱闭包', () => {
    const tasks = [makeTask('a', '2026-01-01'), makeTask('b', '2026-01-02'), makeTask('c', '2026-01-03')];
    const edges = [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')];
    expect(getPredecessorClosure('c', tasks, edges)).toEqual(new Set(['a', 'b']));
    expect(getPredecessorClosure('a', tasks, edges)).toEqual(new Set());
  });
});

describe('layoutGraph', () => {
  it('生成所有节点的坐标', () => {
    const tasks = [makeTask('a', '2026-01-01'), makeTask('b', '2026-01-02')];
    const edges = [makeEdge('e1', 'a', 'b')];
    const result = layoutGraph(tasks, edges, CONFIG);
    expect(result.positions.has('a')).toBe(true);
    expect(result.positions.has('b')).toBe(true);
    // 不同格：b 在 a 右侧（X 更大）；新布局下同格内按 depth 分列，各格 baseY 相同
    expect(result.positions.get('b')!.x).toBeGreaterThan(result.positions.get('a')!.x);
  });

  it('不同格的节点 X 不同，且不上下对齐', () => {
    const tasks = [makeTask('a', '2026-01-01'), makeTask('b', '2026-01-08')];
    const edges = [makeEdge('e1', 'a', 'b')];
    const result = layoutGraph(tasks, edges, CONFIG);
    expect(result.positions.get('b')!.x).toBeGreaterThan(result.positions.get('a')!.x);
  });

  it('同格同深度多节点按精确时间排序', () => {
    const tasks = [
      makeTask('a', '2026-01-01T10:00:00'),
      makeTask('b', '2026-01-01T14:00:00'),
      makeTask('c', '2026-01-01T09:00:00'),
    ];
    const result = layoutGraph(tasks, [], CONFIG);
    const yA = result.positions.get('a')!.y;
    const yB = result.positions.get('b')!.y;
    const yC = result.positions.get('c')!.y;
    expect(yC).toBeLessThan(yA);
    expect(yA).toBeLessThan(yB);
  });

  it('同格内有依赖关系的节点按 depth 分列（a→b, c→b 同格，ac 同列，b 靠近前驱）', () => {
    // a→b, c→b，abc ddl 相同（同格）。depth 反转后 a/c depth=1（b 前驱），b depth=0（叶子）。
    // a/c 同列，b 在右列。barycenter 坐标分配让 b 靠近前驱（desired Y = (a.y+c.y)/2）。
    const tasks = [
      makeTask('a', '2026-01-01T10:00:00'),
      makeTask('b', '2026-01-01T10:00:00'),
      makeTask('c', '2026-01-01T10:00:00'),
    ];
    const edges = [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'c', 'b')];
    const result = layoutGraph(tasks, edges, CONFIG);
    const xA = result.positions.get('a')!.x;
    const xB = result.positions.get('b')!.x;
    const xC = result.positions.get('c')!.x;
    // a/c 同列（depth 1），b 在右列（depth 0）
    expect(xA).toBeCloseTo(xC, 0);
    expect(xB).toBeGreaterThan(xA);
    // barycenter 坐标分配：b 的 desired Y = (a.y+c.y)/2，b 在 a/c 范围内（靠近前驱，非严格居中）
    const yA = result.positions.get('a')!.y;
    const yB = result.positions.get('b')!.y;
    const yC = result.positions.get('c')!.y;
    expect(yB).toBeGreaterThanOrEqual(yA);
    expect(yB).toBeLessThanOrEqual(yC);
  });

  it('同格内多层依赖按 depth 分列（a→b→c 同格，a/b/c 各占一列）', () => {
    const tasks = [
      makeTask('a', '2026-01-01T10:00:00'),
      makeTask('b', '2026-01-01T10:00:00'),
      makeTask('c', '2026-01-01T10:00:00'),
    ];
    const edges = [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')];
    const result = layoutGraph(tasks, edges, CONFIG);
    const xA = result.positions.get('a')!.x;
    const xB = result.positions.get('b')!.x;
    const xC = result.positions.get('c')!.x;
    // a depth=0 最左，b depth=1 中列，c depth=2 最右
    expect(xA).toBeLessThan(xB);
    expect(xB).toBeLessThan(xC);
  });

  it('fitContent 模式格宽随内容变化', () => {
    const longContent = '这是一段很长很长的日程内容用于测试宽度计算逻辑';
    const tasks = [makeTask('a', '2026-01-01', longContent), makeTask('b', '2026-01-08', '短')];
    const fitConfig: GraphConfig = { ...CONFIG, granularityLayoutMode: 'fitContent' };
    const measures = measureNodes(tasks);
    const result = layoutGraph(tasks, [], fitConfig);
    const widthA = result.grid.cellWidths[deadlineToCellIndex('2026-01-01', 'day', result.grid.cells[0].start)];
    const widthB = result.grid.cellWidths[deadlineToCellIndex('2026-01-08', 'day', result.grid.cells[0].start)];
    expect(widthA).toBeGreaterThan(widthB);
    expect(measures[0].width).toBeGreaterThan(measures[1].width);
  });

  it('空格在 fitContent 下使用最小宽度', () => {
    const tasks = [makeTask('a', '2026-01-01')];
    const fitConfig: GraphConfig = { ...CONFIG, granularityLayoutMode: 'fitContent' };
    const result = layoutGraph(tasks, [], fitConfig);
    const emptyCellWidth = result.grid.cellWidths[5];
    expect(emptyCellWidth).toBe(80);
  });

  it('grid 包含 cells 与 cellWidths', () => {
    const result = layoutGraph([makeTask('a', '2026-01-01')], [], CONFIG);
    expect(result.grid.cells.length).toBeGreaterThan(0);
    expect(result.grid.cellWidths.length).toBe(result.grid.cells.length);
  });
});

describe('equal 模式格宽（参照 fitContent 的内容宽度）', () => {
  type Box = { id: string; left: number; right: number; top: number; bottom: number };

  function boxes(tasks: Task[], result: ReturnType<typeof layoutGraph>): Box[] {
    const measureMap = new Map(measureNodes(tasks).map((m) => [m.id, m]));
    return tasks.map((t) => {
      const p = result.positions.get(t.id)!;
      const m = measureMap.get(t.id)!;
      return { id: t.id, left: p.x, right: p.x + m.width, top: p.y, bottom: p.y + m.height };
    });
  }

  function findOverlaps(tasks: Task[], result: ReturnType<typeof layoutGraph>) {
    const bs = boxes(tasks, result);
    const overlaps: string[] = [];
    for (let i = 0; i < bs.length; i++) {
      for (let j = i + 1; j < bs.length; j++) {
        const a = bs[i];
        const b = bs[j];
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 0 && oy > 0) overlaps.push(`${a.id}/${b.id}`);
      }
    }
    return overlaps;
  }

  it('同格 3 列（a→b→c 同一天）不再重叠，格宽与 fitContent 一致', () => {
    const tasks = [
      makeTask('a', '2026-01-01T10:00:00'),
      makeTask('b', '2026-01-01T10:00:00'),
      makeTask('c', '2026-01-01T10:00:00'),
    ];
    const edges = [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')];
    const equal = layoutGraph(tasks, edges, CONFIG);
    const fit = layoutGraph(tasks, edges, { ...CONFIG, granularityLayoutMode: 'fitContent' });

    expect(findOverlaps(tasks, equal)).toEqual([]);
    // 等宽 = 所有格统一，且等于 fitContent 计算出所需的最大宽度
    expect(new Set(equal.grid.cellWidths).size).toBe(1);
    expect(equal.grid.cellWidths[0]).toBe(Math.max(...fit.grid.cellWidths));
    expect(equal.grid.cellWidths[0]).toBe(520);
    // X 仍按 depth 降序：a 最左、c 最右
    const xa = equal.positions.get('a')!.x;
    const xb = equal.positions.get('b')!.x;
    const xc = equal.positions.get('c')!.x;
    expect(xa).toBeLessThan(xb);
    expect(xb).toBeLessThan(xc);
  });

  it('同格 4 列仍不重叠且所有节点在格内', () => {
    const tasks = ['a', 'b', 'c', 'd'].map((id) => makeTask(id, '2026-01-01T10:00:00'));
    const edges = [
      makeEdge('e1', 'a', 'b'),
      makeEdge('e2', 'b', 'c'),
      makeEdge('e3', 'c', 'd'),
    ];
    const result = layoutGraph(tasks, edges, CONFIG);
    expect(findOverlaps(tasks, result)).toEqual([]);
    expect(result.grid.cellWidths[0]).toBe(680);
    const cellLeft = 40;
    const cellRight = cellLeft + result.grid.cellWidths[0];
    for (const b of boxes(tasks, result)) {
      expect(b.left).toBeGreaterThanOrEqual(cellLeft);
      expect(b.right).toBeLessThanOrEqual(cellRight);
    }
  });

  it('相邻两格各 2 列时跨格不重叠', () => {
    const tasks = [
      makeTask('a', '2026-01-01T10:00:00'),
      makeTask('b', '2026-01-01T18:00:00'),
      makeTask('c', '2026-01-02T10:00:00'),
      makeTask('d', '2026-01-02T18:00:00'),
    ];
    const edges = [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'c', 'd')];
    const result = layoutGraph(tasks, edges, CONFIG);
    expect(findOverlaps(tasks, result)).toEqual([]);
    expect(result.grid.cellWidths[0]).toBe(360);
  });

  it('单节点图保留 equalCellWidth 下限 200', () => {
    const result = layoutGraph([makeTask('a', '2026-01-01')], [], CONFIG);
    expect(result.grid.cellWidths.every((w) => w === 200)).toBe(true);
  });

  it('宽内容节点在 equal 模式下格宽随内容增长且节点不出格', () => {
    const content = '这是一段很长很长的日程内容文本';
    const tasks = [makeTask('w', '2026-01-01T10:00:00', content)];
    const equal = layoutGraph(tasks, [], CONFIG);
    const fit = layoutGraph(tasks, [], { ...CONFIG, granularityLayoutMode: 'fitContent' });
    expect(equal.grid.cellWidths[0]).toBe(fit.grid.cellWidths[0]);
    expect(equal.grid.cellWidths[0]).toBeGreaterThan(200);
    const box = boxes(tasks, equal)[0];
    expect(box.left).toBeGreaterThanOrEqual(40);
    expect(box.right).toBeLessThanOrEqual(40 + equal.grid.cellWidths[0]);
  });
});

describe('minimizeCrossingsInCell (Sugiyama barycenter + dummy)', () => {
  function makeMeasureMap(tasks: Task[]) {
    const measures = measureNodes(tasks);
    return new Map(measures.map((m) => [m.id, m]));
  }

  it('单列直接返回 deadline + intraLayerOrder 排序', () => {
    const tasks = [
      makeTask('a', '2026-01-01T10:00:00'),
      makeTask('b', '2026-01-01T09:00:00'),
      makeTask('c', '2026-01-01T14:00:00'),
    ];
    const depthMap = new Map<number, Task[]>([[0, tasks]]);
    const { columns } = minimizeCrossingsInCell(depthMap, [], makeMeasureMap(tasks));
    const col = columns.get(0)!;
    // 按 deadline 升序：b(09) < a(10) < c(14)
    expect(col.map((p) => p.task.id)).toEqual(['b', 'a', 'c']);
  });

  it('无边多列：保持初始 deadline 排序（barycenter 无邻居不改变顺序）', () => {
    const tasks = [
      makeTask('a', '2026-01-01T10:00:00'),
      makeTask('b', '2026-01-01T09:00:00'),
    ];
    const depthMap = new Map<number, Task[]>([[0, [tasks[0]]], [1, [tasks[1]]]]);
    const { columns } = minimizeCrossingsInCell(depthMap, [], makeMeasureMap(tasks));
    expect(columns.get(0)!.map((p) => p.task.id)).toEqual(['a']);
    expect(columns.get(1)!.map((p) => p.task.id)).toEqual(['b']);
  });

  it('a→b→c, d→c 同格：d 在 a 下方（barycenter + dummy 让 d→c 避开 b）', () => {
    // a→b→c, d→c，同格同 ddl。depth: a=0, d=0, b=1, c=2
    // d→c 跨层边（0→2），在列1 插 dummy
    // barycenter 让 d 移到 a 下方，d→c 边在列1 下方（dummy 位置），不经过 b
    const tasks = [
      makeTask('a', '2026-01-01T10:00:00'),
      makeTask('b', '2026-01-01T10:00:00'),
      makeTask('c', '2026-01-01T10:00:00'),
      makeTask('d', '2026-01-01T10:00:00'),
    ];
    const edges = [
      makeEdge('e1', 'a', 'b'),
      makeEdge('e2', 'b', 'c'),
      makeEdge('e3', 'd', 'c'),
    ];
    const depthMap = new Map<number, Task[]>([
      [0, [tasks[0], tasks[3]]], // a, d
      [1, [tasks[1]]],            // b
      [2, [tasks[2]]],            // c
    ]);
    const { columns } = minimizeCrossingsInCell(depthMap, edges, makeMeasureMap(tasks));
    const col0 = columns.get(0)!;
    // d 在 a 下方（barycenter 让 d→c 边避开 b）
    const idxA = col0.findIndex((p) => p.task.id === 'a');
    const idxD = col0.findIndex((p) => p.task.id === 'd');
    expect(idxA).toBeGreaterThanOrEqual(0);
    expect(idxD).toBeGreaterThanOrEqual(0);
    expect(idxD).toBeGreaterThan(idxA);
  });

  it('a→b→c, d→c 同格（layoutGraph 集成，居中对齐）：d.Y > a.Y 且 d.Y > b.Y', () => {
    const tasks = [
      makeTask('a', '2026-01-01T10:00:00'),
      makeTask('b', '2026-01-01T10:00:00'),
      makeTask('c', '2026-01-01T10:00:00'),
      makeTask('d', '2026-01-01T10:00:00'),
    ];
    const edges = [
      makeEdge('e1', 'a', 'b'),
      makeEdge('e2', 'b', 'c'),
      makeEdge('e3', 'd', 'c'),
    ];
    const result = layoutGraph(tasks, edges, CONFIG);
    const yA = result.positions.get('a')!.y;
    const yB = result.positions.get('b')!.y;
    const yD = result.positions.get('d')!.y;
    // d 在 a 下方（barycenter 让 d→c 边避开 b）
    expect(yD).toBeGreaterThan(yA);
    // d 在 b 下方（d→c 边从下方出发不经过 b 的 handle）
    expect(yD).toBeGreaterThan(yB);
  });

  it('初始 d 在 a 上方时 barycenter 仍能让 d→c 避开 b', () => {
    // 通过 intraLayerOrder 让初始 d 在 a 上方，验证 barycenter 仍能让 d→c 避开 b
    // barycenter 策略：让 dummy（d→c 在列1 的虚拟点）对齐 d，与 b 不同 Y，d→c 边避开 b
    // depth 反转后（barycenter 从 depth 大=前驱方向开始），d 移到 a 下方，dummy 在 b 下方对齐 d
    const tasks = [
      { ...makeTask('a', '2026-01-01T10:00:00'), intraLayerOrder: 1 },
      { ...makeTask('b', '2026-01-01T10:00:00'), intraLayerOrder: 0 },
      { ...makeTask('c', '2026-01-01T10:00:00'), intraLayerOrder: 0 },
      { ...makeTask('d', '2026-01-01T10:00:00'), intraLayerOrder: 0 },
    ];
    const edges = [
      makeEdge('e1', 'a', 'b'),
      makeEdge('e2', 'b', 'c'),
      makeEdge('e3', 'd', 'c'),
    ];
    const result = layoutGraph(tasks, edges, CONFIG);
    const yD = result.positions.get('d')!.y;
    const yB = result.positions.get('b')!.y;
    const yA = result.positions.get('a')!.y;
    // d 和 b 不在同一 Y（barycenter 让 dummy 对齐 d 占位，b 在 dummy 另一侧，d→c 边避开 b 的 handle）
    expect(yD).not.toBe(yB);
    // depth 反转后 d 移到 a 下方（barycenter 方向反转）
    expect(yD).toBeGreaterThan(yA);
    // b 在 d 上方（dummy 占位让 b 上移，d→c 边从下方出发避开 b）
    expect(yB).toBeLessThan(yD);
  });

  it('barycenter 坐标分配：单列短节点靠近前驱（非严格居中）', () => {
    // 列0 两个节点（a,c 是 b 前驱），列1 一个节点（b）。b 的 desired Y = (a.y+c.y)/2，靠近前驱。
    const tasks = [
      makeTask('a', '2026-01-01T10:00:00'),
      makeTask('c', '2026-01-01T10:00:00'),
      makeTask('b', '2026-01-01T10:00:00'),
    ];
    const edges = [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'c', 'b')];
    const result = layoutGraph(tasks, edges, CONFIG);
    const yA = result.positions.get('a')!.y;
    const yC = result.positions.get('c')!.y;
    const yB = result.positions.get('b')!.y;
    // b 的 desired Y = (a.y+c.y)/2，在 a/c 范围内（barycenter 驱动，非旧版严格居中）
    expect(yB).toBeGreaterThanOrEqual(yA);
    expect(yB).toBeLessThanOrEqual(yC);
  });
});

describe('buildAdjacencyMaps', () => {
  it('前驱后继映射正确', () => {
    const tasks = [makeTask('a', '2026-01-01'), makeTask('b', '2026-01-02')];
    const edges = [makeEdge('e1', 'a', 'b')];
    const { predecessors, successors } = buildAdjacencyMaps(tasks, edges);
    expect(predecessors.get('b')).toEqual(['a']);
    expect(successors.get('a')).toEqual(['b']);
    expect(predecessors.get('a')).toEqual([]);
  });
});

describe('reflowSubtree', () => {
  it('positions 仅包含受影响子树（root + 后继闭包），grid/depths 仍是全图', () => {
    const tasks = [
      makeTask('a', '2026-01-01'),
      makeTask('b', '2026-01-02'),
      makeTask('c', '2026-01-03'),
      makeTask('x', '2026-01-04'),
    ];
    const edges = [makeEdge('e1', 'a', 'b'), makeEdge('e2', 'b', 'c')];
    const result = reflowSubtree('a', tasks, edges, CONFIG);
    // a 的后继闭包 = {b, c}，加 a 自身 = {a, b, c}；x 与 a 无后继关系不在 positions
    expect(result.positions.has('a')).toBe(true);
    expect(result.positions.has('b')).toBe(true);
    expect(result.positions.has('c')).toBe(true);
    expect(result.positions.has('x')).toBe(false);
    // grid 与 depths 仍是全图（供渲染层取格信息与全图深度）
    expect(result.depths.get('x')).toBe(0);
    expect(result.grid.cells.length).toBeGreaterThan(0);
  });

  it('根节点（无后继）reflow 仅返回自身', () => {
    const tasks = [makeTask('a', '2026-01-01'), makeTask('b', '2026-01-02')];
    const edges: DepEdge[] = [];
    const result = reflowSubtree('a', tasks, edges, CONFIG);
    expect(result.positions.has('a')).toBe(true);
    expect(result.positions.has('b')).toBe(false);
  });
});
