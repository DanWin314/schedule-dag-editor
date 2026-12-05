import { describe, it, expect } from 'vitest';
import { wouldCreateCycle, hasCycle } from './dag';
import { cascadeSuccessors, validatePredecessorMove } from './timeConsistency';
import { computeDeleteReconnect } from './deleteReconnect';
import type { Task, DepEdge } from '../types';

function mkTask(id: string, deadline: string): Task {
  return { id, deadline, content: id, type: 'default', status: 'todo' };
}
function mkEdge(id: string, s: string, t: string): DepEdge {
  return { id, source: s, target: t };
}

describe('wouldCreateCycle', () => {
  it('自环判为环', () => {
    expect(wouldCreateCycle([], 'a', 'a')).toBe(true);
  });

  it('无环边返回 false', () => {
    const edges = [mkEdge('e1', 'a', 'b')];
    expect(wouldCreateCycle(edges, 'b', 'c')).toBe(false);
  });

  it('反向成环返回 true', () => {
    const edges = [mkEdge('e1', 'a', 'b'), mkEdge('e2', 'b', 'c')];
    expect(wouldCreateCycle(edges, 'c', 'a')).toBe(true);
  });

  it('多跳反向成环', () => {
    const edges = [mkEdge('e1', 'a', 'b'), mkEdge('e2', 'b', 'c'), mkEdge('e3', 'c', 'd')];
    expect(wouldCreateCycle(edges, 'd', 'b')).toBe(true);
  });
});

describe('hasCycle', () => {
  it('无环图返回 false', () => {
    const tasks = [mkTask('a', '2026-01-01'), mkTask('b', '2026-01-02')];
    const edges = [mkEdge('e1', 'a', 'b')];
    expect(hasCycle(tasks, edges)).toBe(false);
  });

  it('有环返回 true', () => {
    const tasks = [mkTask('a', '2026-01-01'), mkTask('b', '2026-01-02')];
    const edges = [mkEdge('e1', 'a', 'b'), mkEdge('e2', 'b', 'a')];
    expect(hasCycle(tasks, edges)).toBe(true);
  });
});

describe('cascadeSuccessors', () => {
  it('后移后继级联后移', () => {
    const tasks = [
      mkTask('a', '2026-01-01'),
      mkTask('b', '2026-01-03'),
      mkTask('c', '2026-01-05'),
    ];
    const edges = [mkEdge('e1', 'a', 'b'), mkEdge('e2', 'b', 'c')];
    const result = cascadeSuccessors('a', '2026-01-04', tasks, edges);
    expect(result.updated.get('b')).toBeDefined();
    expect(new Date(result.updated.get('b')!).getTime()).toBeGreaterThanOrEqual(new Date('2026-01-04').getTime());
  });

  it('不反向回溯入边', () => {
    const tasks = [
      mkTask('a', '2026-01-01'),
      mkTask('b', '2026-01-05'),
      mkTask('c', '2026-01-03'),
    ];
    const edges = [mkEdge('e1', 'a', 'b'), mkEdge('e2', 'c', 'b')];
    const result = cascadeSuccessors('a', '2026-01-01', tasks, edges);
    expect(result.updated.has('c')).toBe(false);
  });

  it('汇聚点取最大前驱时间', () => {
    const tasks = [
      mkTask('a', '2026-01-01'),
      mkTask('b', '2026-01-02'),
      mkTask('c', '2026-01-03'),
    ];
    const edges = [mkEdge('e1', 'a', 'c'), mkEdge('e2', 'b', 'c')];
    const result = cascadeSuccessors('a', '2026-01-06', tasks, edges);
    expect(result.updated.has('c')).toBe(true);
    expect(new Date(result.updated.get('c')!).getTime()).toBeGreaterThanOrEqual(new Date('2026-01-06').getTime());
  });

  it('多前驱汇聚被反复抬升：a→c, a→b→c，a 抬升后 b、c 都应被抬到 a 的新值', () => {
    // b 既是 a 的直接后继，又是 c 的前驱；c 有两条前驱路径 a→c 和 a→b→c。
    // 旧实现用 updated.has(cur) 提前跳过，c 第一次入队时 b 尚未被抬升，
    // 会漏抬。修复后 c 应被抬到 a 的新 deadline。
    const tasks = [
      mkTask('a', '2026-01-01'),
      mkTask('b', '2026-01-02'),
      mkTask('c', '2026-01-03'),
    ];
    const edges = [
      mkEdge('e1', 'a', 'c'),
      mkEdge('e2', 'a', 'b'),
      mkEdge('e3', 'b', 'c'),
    ];
    const result = cascadeSuccessors('a', '2026-01-10', tasks, edges);
    expect(result.updated.has('b')).toBe(true);
    expect(new Date(result.updated.get('b')!).getTime()).toBeGreaterThanOrEqual(new Date('2026-01-10').getTime());
    expect(result.updated.has('c')).toBe(true);
    expect(new Date(result.updated.get('c')!).getTime()).toBeGreaterThanOrEqual(new Date('2026-01-10').getTime());
  });
});

describe('validatePredecessorMove', () => {
  it('前移到前驱之前判违规', () => {
    const tasks = [mkTask('a', '2026-01-05'), mkTask('b', '2026-01-10')];
    const edges = [mkEdge('e1', 'a', 'b')];
    const result = validatePredecessorMove('b', '2026-01-03', tasks, edges);
    expect(result.valid).toBe(false);
    expect(result.violatingPredecessors).toContain('a');
  });

  it('前移仍在前驱之后判合法', () => {
    const tasks = [mkTask('a', '2026-01-05'), mkTask('b', '2026-01-10')];
    const edges = [mkEdge('e1', 'a', 'b')];
    const result = validatePredecessorMove('b', '2026-01-07', tasks, edges);
    expect(result.valid).toBe(true);
  });
});

describe('computeDeleteReconnect', () => {
  it('单入单出自动直连', () => {
    const edges = [mkEdge('e1', 'a', 'b'), mkEdge('e2', 'b', 'c')];
    const result = computeDeleteReconnect('b', edges);
    expect(result.autoReconnected).toBe(true);
    expect(result.edgesToAdd).toHaveLength(1);
    expect(result.edgesToAdd[0]).toEqual({ source: 'a', target: 'c' });
  });

  it('多入多出全断开', () => {
    const edges = [
      mkEdge('e1', 'a', 'c'), mkEdge('e2', 'b', 'c'),
      mkEdge('e3', 'c', 'd'),
    ];
    const result = computeDeleteReconnect('c', edges);
    expect(result.autoReconnected).toBe(false);
    expect(result.edgesToAdd).toHaveLength(0);
    expect(result.danglingPredecessors).toEqual(['a', 'b']);
    expect(result.danglingSuccessors).toEqual(['d']);
  });

  it('根节点（入度0）删除仅移除边', () => {
    const edges = [mkEdge('e1', 'a', 'b')];
    const result = computeDeleteReconnect('a', edges);
    expect(result.autoReconnected).toBe(false);
    expect(result.edgesToAdd).toHaveLength(0);
    expect(result.danglingSuccessors).toEqual(['b']);
  });
});
