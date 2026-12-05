import { describe, it, expect } from 'vitest';
import { computeColors, hashTypeToPalette } from './modes';
import type { Task, DepEdge } from '../types';

function mkTask(id: string, status: Task['status'] = 'todo', type = 'default'): Task {
  return { id, deadline: '2026-01-01', content: id, type, status };
}
function mkEdge(id: string, s: string, t: string): DepEdge {
  return { id, source: s, target: t };
}

describe('computeColors - progress', () => {
  it('按 status 映射', () => {
    const tasks = [mkTask('a', 'done'), mkTask('b', 'doing'), mkTask('c', 'todo')];
    const result = computeColors(tasks, [], 'progress', null);
    expect(result.classes.get('a')).toContain('color-done');
    expect(result.classes.get('b')).toContain('color-doing');
    expect(result.classes.get('c')).toContain('color-todo');
  });
});

describe('computeColors - dependency', () => {
  it('有焦点时前驱链标红其余灰', () => {
    const tasks = [mkTask('a'), mkTask('b'), mkTask('c'), mkTask('d'), mkTask('e')];
    const edges = [mkEdge('e1', 'a', 'b'), mkEdge('e2', 'b', 'c'), mkEdge('e3', 'd', 'c')];
    const result = computeColors(tasks, edges, 'dependency', 'c');
    expect(result.classes.get('a')).toContain('color-focus-chain');
    expect(result.classes.get('b')).toContain('color-focus-chain');
    expect(result.classes.get('c')).toContain('color-focus');
    expect(result.classes.get('d')).toContain('color-focus-chain');
    expect(result.classes.get('e')).toContain('color-dimmed');
  });

  it('无焦点时回落 complexity', () => {
    const tasks = [mkTask('a'), mkTask('b')];
    const result = computeColors(tasks, [], 'dependency', null);
    expect(result.effectiveMode).toBe('complexity');
    expect(result.classes.get('a')).toContain('color-complexity');
  });
});

describe('computeColors - type', () => {
  it('按 type 哈希到色板', () => {
    const tasks = [mkTask('a', 'todo', 'bug'), mkTask('b', 'todo', 'feature')];
    const result = computeColors(tasks, [], 'type', null);
    expect(result.classes.get('a')![0]).toMatch(/^type-\d$/);
    expect(result.classes.get('b')![0]).toMatch(/^type-\d$/);
  });

  it('相同 type 映射相同色', () => {
    const tasks = [mkTask('a', 'todo', 'bug'), mkTask('b', 'todo', 'bug')];
    const result = computeColors(tasks, [], 'type', null);
    expect(result.classes.get('a')).toEqual(result.classes.get('b'));
  });
});

describe('computeColors - complexity', () => {
  it('按前驱数量渐变', () => {
    const tasks = [mkTask('a'), mkTask('b'), mkTask('c'), mkTask('d')];
    const edges = [mkEdge('e1', 'a', 'd'), mkEdge('e2', 'b', 'd'), mkEdge('e3', 'c', 'd')];
    const result = computeColors(tasks, edges, 'complexity', null);
    expect(result.classes.get('a')).toContain('complexity-0');
    expect(result.classes.get('d')![1]).toMatch(/complexity-[1-4]/);
  });
});

describe('hashTypeToPalette', () => {
  it('返回 type-N 格式', () => {
    expect(hashTypeToPalette('bug')).toMatch(/^type-\d$/);
  });
});
