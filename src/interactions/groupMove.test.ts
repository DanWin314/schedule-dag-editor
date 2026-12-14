import { describe, it, expect } from 'vitest';
import type { Task, DepEdge } from '../types';
import { computeGroupShift } from './groupMove';

function makeTask(id: string, deadline: string): Task {
  return { id, content: id, type: 'default', deadline, status: 'todo' };
}
function makeEdge(source: string, target: string): DepEdge {
  return { id: `${source}->${target}`, source, target };
}

const DAY = 86400000;

describe('computeGroupShift（多选拖动统一时间位移）', () => {
  it('无外部约束时整体平移，保留节点间相对时间距离', () => {
    const tasks = [makeTask('a', '2026-01-01T00:00:00.000Z'), makeTask('b', '2026-01-03T00:00:00.000Z')];
    const edges = [makeEdge('a', 'b')]; // 内部边不约束
    const anchorTarget = '2026-01-04T00:00:00.000Z'; // a 请求 +3d
    const plan = computeGroupShift(['a', 'b'], 'a', anchorTarget, tasks, edges);
    expect(plan).not.toBeNull();
    expect(plan!.clamped).toBe(false);
    expect(plan!.deltaMs).toBe(3 * DAY);
    expect(plan!.deadlines.get('a')).toBe('2026-01-04T00:00:00.000Z');
    expect(plan!.deadlines.get('b')).toBe('2026-01-06T00:00:00.000Z');
    // 相对距离保持 2d
    expect(
      new Date(plan!.deadlines.get('b')!).getTime() - new Date(plan!.deadlines.get('a')!).getTime(),
    ).toBe(2 * DAY);
  });

  it('左移越界时裁剪到外部前驱的约束边界（最早节点 ddl = 前驱 ddl）', () => {
    const tasks = [
      makeTask('p', '2026-01-01T00:00:00.000Z'),
      makeTask('a', '2026-01-02T00:00:00.000Z'),
      makeTask('b', '2026-01-05T00:00:00.000Z'),
    ];
    const edges = [makeEdge('p', 'a'), makeEdge('a', 'b')];
    // a 请求左移 10 天
    const plan = computeGroupShift(['a', 'b'], 'a', '2025-12-23T00:00:00.000Z', tasks, edges);
    expect(plan).not.toBeNull();
    expect(plan!.clamped).toBe(true);
    expect(plan!.deltaMs).toBe(-1 * DAY);
    expect(plan!.deadlines.get('a')).toBe('2026-01-01T00:00:00.000Z');
    expect(plan!.deadlines.get('b')).toBe('2026-01-04T00:00:00.000Z');
  });

  it('右移越界时裁剪到外部后继的约束边界（最晚节点 ddl = 后继 ddl）', () => {
    const tasks = [
      makeTask('a', '2026-01-02T00:00:00.000Z'),
      makeTask('b', '2026-01-05T00:00:00.000Z'),
      makeTask('s', '2026-01-06T00:00:00.000Z'),
    ];
    const edges = [makeEdge('a', 'b'), makeEdge('b', 's')];
    const plan = computeGroupShift(['a', 'b'], 'a', '2026-02-01T00:00:00.000Z', tasks, edges);
    expect(plan).not.toBeNull();
    expect(plan!.clamped).toBe(true);
    expect(plan!.deltaMs).toBe(1 * DAY);
    expect(plan!.deadlines.get('a')).toBe('2026-01-03T00:00:00.000Z');
    expect(plan!.deadlines.get('b')).toBe('2026-01-06T00:00:00.000Z');
  });

  it('同时存在外部前驱与后继时，只允许在区间内移动', () => {
    const tasks = [
      makeTask('p', '2026-01-01T00:00:00.000Z'),
      makeTask('a', '2026-01-02T00:00:00.000Z'),
      makeTask('b', '2026-01-05T00:00:00.000Z'),
      makeTask('s', '2026-01-10T00:00:00.000Z'),
    ];
    const edges = [makeEdge('p', 'a'), makeEdge('a', 'b'), makeEdge('b', 's')];
    // 区间：delta ∈ [-1d, +5d]
    const right = computeGroupShift(['a', 'b'], 'a', '2026-01-20T00:00:00.000Z', tasks, edges);
    expect(right!.deltaMs).toBe(5 * DAY);
    expect(right!.deadlines.get('b')).toBe('2026-01-10T00:00:00.000Z');

    const left = computeGroupShift(['a', 'b'], 'a', '2025-12-01T00:00:00.000Z', tasks, edges);
    expect(left!.deltaMs).toBe(-1 * DAY);
    expect(left!.deadlines.get('a')).toBe('2026-01-01T00:00:00.000Z');

    const inside = computeGroupShift(['a', 'b'], 'a', '2026-01-04T00:00:00.000Z', tasks, edges);
    expect(inside!.clamped).toBe(false);
    expect(inside!.deltaMs).toBe(2 * DAY);
  });

  it('约束按每个选中节点的外部前驱分别计算，而不是只看全局最早/最晚', () => {
    // x 无前驱、y 有外部前驱 p（ddl 01-04）。选中 x(01-02) 与 y(01-05)。
    // 下界由 y 决定：p - y = -1d；x 左移到 01-01 也不违反约束（x 无外部前驱）。
    const tasks = [
      makeTask('p', '2026-01-04T00:00:00.000Z'),
      makeTask('x', '2026-01-02T00:00:00.000Z'),
      makeTask('y', '2026-01-05T00:00:00.000Z'),
    ];
    const edges = [makeEdge('p', 'y')];
    const plan = computeGroupShift(['x', 'y'], 'x', '2025-12-01T00:00:00.000Z', tasks, edges);
    expect(plan!.deltaMs).toBe(-1 * DAY);
    expect(plan!.deadlines.get('x')).toBe('2026-01-01T00:00:00.000Z');
    expect(plan!.deadlines.get('y')).toBe('2026-01-04T00:00:00.000Z');
  });

  it('anchorId 未包含在 selectedIds 中时自动纳入选中集合', () => {
    const tasks = [makeTask('a', '2026-01-01T00:00:00.000Z'), makeTask('b', '2026-01-02T00:00:00.000Z')];
    const plan = computeGroupShift(['a'], 'b', '2026-01-03T00:00:00.000Z', tasks, []);
    expect(plan!.deadlines.get('a')).toBe('2026-01-02T00:00:00.000Z');
    expect(plan!.deadlines.get('b')).toBe('2026-01-03T00:00:00.000Z');
  });

  it('位移为 0 时不改动 deadline 字符串', () => {
    const tasks = [makeTask('a', '2026-01-01T00:00:00.000Z'), makeTask('b', '2026-01-02T00:00:00.000Z')];
    const plan = computeGroupShift(['a', 'b'], 'a', '2026-01-01T00:00:00.000Z', tasks, []);
    expect(plan!.deltaMs).toBe(0);
    expect(plan!.clamped).toBe(false);
    expect(plan!.deadlines.get('a')).toBe('2026-01-01T00:00:00.000Z');
    expect(plan!.deadlines.get('b')).toBe('2026-01-02T00:00:00.000Z');
  });

  it('anchor 不存在时返回 null', () => {
    const tasks = [makeTask('a', '2026-01-01T00:00:00.000Z')];
    expect(computeGroupShift(['a'], 'missing', '2026-01-02T00:00:00.000Z', tasks, [])).toBeNull();
  });
});
