import { describe, it, expect, beforeEach, vi } from 'vitest';
import { editor } from './publicApi';
import { useGraphStore } from '../store/graphStore';

describe('editor public API', () => {
  beforeEach(() => {
    useGraphStore.setState({
      tasks: [],
      edges: [],
      focusId: null,
      deleteMode: false,
      past: [],
      future: [],
      config: { granularity: 'day', granularityLayoutMode: 'equal', colorMode: 'progress' },
    });
  });

  it('addTask / getTaskById', () => {
    const id = editor.addTask({ content: 'API测试' });
    expect(editor.getTaskById(id)?.content).toBe('API测试');
  });

  it('addEdge / getPredecessors / getSuccessors', () => {
    const a = editor.addTask({ content: 'a', deadline: '2026-01-01' });
    const b = editor.addTask({ content: 'b', deadline: '2026-01-02' });
    editor.addEdge(a, b);
    expect(editor.getSuccessors(a)).toContain(b);
    expect(editor.getPredecessors(b)).toContain(a);
  });

  it('addEdge 无效节点返回 null', () => {
    expect(editor.addEdge('nonexistent', 'also-nonexistent')).toBeNull();
  });

  it('setStatus / moveDeadline', () => {
    const id = editor.addTask();
    editor.setStatus(id, 'done');
    expect(editor.getTaskById(id)?.status).toBe('done');
    editor.moveDeadline(id, '2026-06-01T10:00:00');
    expect(editor.getTaskById(id)?.deadline).toBe('2026-06-01T10:00:00');
  });

  it('getByDepth', () => {
    const a = editor.addTask({ content: 'a', deadline: '2026-01-01' });
    const b = editor.addTask({ content: 'b', deadline: '2026-01-02' });
    editor.addEdge(a, b);
    // depth = 最长后继路径：b=0（叶子），a=1（b 的前驱）
    expect(editor.getByDepth(0)).toContain(b);
    expect(editor.getByDepth(1)).toContain(a);
  });

  it('事件订阅: task:add 触发', () => {
    const handler = vi.fn();
    editor.on('task:add', handler);
    const id = editor.addTask({ content: '事件测试' });
    expect(handler).toHaveBeenCalledWith({ task: expect.objectContaining({ id, content: '事件测试' }) });
    editor.off('task:add', handler);
  });

  it('事件订阅: status:change 触发', () => {
    const id = editor.addTask();
    const handler = vi.fn();
    editor.on('status:change', handler);
    editor.setStatus(id, 'doing');
    expect(handler).toHaveBeenCalledWith({ id, status: 'doing' });
    editor.off('status:change', handler);
  });

  it('事件订阅: deadline:change 触发', () => {
    const id = editor.addTask();
    const handler = vi.fn();
    editor.on('deadline:change', handler);
    editor.moveDeadline(id, '2026-03-01T12:00:00');
    expect(handler).toHaveBeenCalledWith({ id, deadline: '2026-03-01T12:00:00' });
    editor.off('deadline:change', handler);
  });

  it('getAllTasks / getAllEdges', () => {
    editor.addTask();
    expect(editor.getAllTasks()).toHaveLength(1);
    expect(editor.getAllEdges()).toHaveLength(0);
  });
});
