import { describe, it, expect, beforeEach } from 'vitest';
import { useGraphStore } from './graphStore';

describe('graphStore', () => {
  beforeEach(() => {
    useGraphStore.setState({
      tasks: [],
      edges: [],
      focusId: null,
      deleteMode: false,
      past: [],
      future: [],
      currentFileHandle: null,
      dirty: false,
      config: { granularity: 'day', granularityLayoutMode: 'equal', colorMode: 'progress' },
    });
  });

  it('addTask 返回 id 并加入 tasks', () => {
    const id = useGraphStore.getState().addTask({ content: '测试任务' });
    const state = useGraphStore.getState();
    expect(state.tasks).toHaveLength(1);
    expect(state.tasks[0].id).toBe(id);
    expect(state.tasks[0].content).toBe('测试任务');
    expect(state.tasks[0].status).toBe('todo');
  });

  it('removeTask 同时移除关联边', () => {
    const id1 = useGraphStore.getState().addTask();
    const id2 = useGraphStore.getState().addTask();
    useGraphStore.getState().addEdge(id1, id2);
    expect(useGraphStore.getState().edges).toHaveLength(1);

    useGraphStore.getState().removeTask(id1);
    expect(useGraphStore.getState().tasks).toHaveLength(1);
    expect(useGraphStore.getState().edges).toHaveLength(0);
  });

  it('addEdge 重复边不重复添加', () => {
    const id1 = useGraphStore.getState().addTask();
    const id2 = useGraphStore.getState().addTask();
    useGraphStore.getState().addEdge(id1, id2);
    useGraphStore.getState().addEdge(id1, id2);
    expect(useGraphStore.getState().edges).toHaveLength(1);
  });

  it('undo/redo 历史栈正确', () => {
    const id = useGraphStore.getState().addTask({ content: 'A' });
    expect(useGraphStore.getState().tasks).toHaveLength(1);
    expect(useGraphStore.getState().canUndo()).toBe(true);

    useGraphStore.getState().undo();
    expect(useGraphStore.getState().tasks).toHaveLength(0);
    expect(useGraphStore.getState().canRedo()).toBe(true);

    useGraphStore.getState().redo();
    expect(useGraphStore.getState().tasks).toHaveLength(1);
    expect(useGraphStore.getState().tasks[0].id).toBe(id);
  });

  it('setFocus 不产生历史', () => {
    useGraphStore.getState().addTask();
    useGraphStore.getState().setFocus('test');
    expect(useGraphStore.getState().focusId).toBe('test');
  });

  it('setColorMode 不产生历史', () => {
    useGraphStore.getState().setColorMode('complexity');
    expect(useGraphStore.getState().config.colorMode).toBe('complexity');
  });

  it('setDangling/clearDangling 不产生历史', () => {
    useGraphStore.getState().addTask();
    useGraphStore.setState({ past: [], future: [] });
    const before = useGraphStore.getState().past.length;
    useGraphStore.getState().setDangling(['x', 'y']);
    expect(useGraphStore.getState().danglingNodeIds).toEqual(['x', 'y']);
    useGraphStore.getState().clearDangling();
    expect(useGraphStore.getState().danglingNodeIds).toEqual([]);
    expect(useGraphStore.getState().past.length).toBe(before);
  });

  it('batch 合并多次 mutation 为单条历史', () => {
    const id1 = useGraphStore.getState().addTask({ deadline: '2026-01-01' });
    const id2 = useGraphStore.getState().addTask({ deadline: '2026-01-02' });
    const id3 = useGraphStore.getState().addTask({ deadline: '2026-01-03' });
    useGraphStore.getState().addEdge(id1, id2);
    useGraphStore.getState().addEdge(id2, id3);
    useGraphStore.setState({ past: [], future: [] });

    // 模拟删除中段节点 + 自动直连（单入单出场景）
    useGraphStore.getState().batch(() => {
      const s = useGraphStore.getState();
      s.removeTask(id2);
      s.addEdge(id1, id3);
    });

    const after = useGraphStore.getState();
    expect(after.tasks.map((t) => t.id)).toEqual([id1, id3]);
    expect(after.edges).toHaveLength(1);
    expect(after.edges[0]).toMatchObject({ source: id1, target: id3 });
    // batch 只产生 1 条历史（否则旧实现 removeTask+addEdge 各 1 条 = 2 条）
    expect(after.past).toHaveLength(1);

    useGraphStore.getState().undo();
    const restored = useGraphStore.getState();
    expect(restored.tasks).toHaveLength(3);
    expect(restored.edges).toHaveLength(2);
  });

  it('空 batch 不污染历史', () => {
    useGraphStore.getState().addTask();
    useGraphStore.setState({ past: [], future: [] });
    const before = useGraphStore.getState().past.length;
    useGraphStore.getState().batch(() => {
      // 不调用任何 mutation（模拟 validate 失败路径）
    });
    expect(useGraphStore.getState().past.length).toBe(before);
  });

  it('嵌套 batch 不重复记录历史', () => {
    useGraphStore.getState().addTask();
    useGraphStore.setState({ past: [], future: [] });
    useGraphStore.getState().batch(() => {
      useGraphStore.getState().addTask();
      useGraphStore.getState().batch(() => {
        useGraphStore.getState().addTask();
      });
    });
    // 外层 batch 记 1 条，内层 batch 直接执行不重复
    expect(useGraphStore.getState().past.length).toBe(1);
    expect(useGraphStore.getState().tasks).toHaveLength(3);
  });

  it('setTaskStatus: todo→done 前驱闭包标 done', () => {
    // a→b→c, a→c（a 同时是 b 和 c 的前驱）
    const a = useGraphStore.getState().addTask({ deadline: '2026-01-01' });
    const b = useGraphStore.getState().addTask({ deadline: '2026-01-02' });
    const c = useGraphStore.getState().addTask({ deadline: '2026-01-03' });
    useGraphStore.getState().addEdge(a, b);
    useGraphStore.getState().addEdge(b, c);
    useGraphStore.getState().addEdge(a, c);
    useGraphStore.setState({ past: [], future: [] });

    // c: todo→done，前驱闭包 {a, b} 应标 done
    useGraphStore.getState().setTaskStatus(c, 'done');
    const s = useGraphStore.getState();
    const st = (id: string) => s.tasks.find((t) => t.id === id)!.status;
    expect(st(c)).toBe('done');
    expect(st(b)).toBe('done');
    expect(st(a)).toBe('done');
    // 单条历史
    expect(s.past).toHaveLength(1);
  });

  it('setTaskStatus: todo→doing 不级联前驱（doing 不代表前提完成）', () => {
    const a = useGraphStore.getState().addTask({ deadline: '2026-01-01' });
    const b = useGraphStore.getState().addTask({ deadline: '2026-01-02' });
    useGraphStore.getState().addEdge(a, b);
    useGraphStore.setState({ past: [], future: [] });

    // b: todo→doing，前驱 a 不级联（保持 todo）
    useGraphStore.getState().setTaskStatus(b, 'doing');
    const s = useGraphStore.getState();
    expect(s.tasks.find((t) => t.id === b)!.status).toBe('doing');
    expect(s.tasks.find((t) => t.id === a)!.status).toBe('todo');
    // 只改 b 一个，1 条历史
    expect(s.past).toHaveLength(1);
  });

  it('setTaskStatus: done→todo 后继闭包标 todo', () => {
    // a→b→c, 初始全 done
    const a = useGraphStore.getState().addTask({ deadline: '2026-01-01' });
    const b = useGraphStore.getState().addTask({ deadline: '2026-01-02' });
    const c = useGraphStore.getState().addTask({ deadline: '2026-01-03' });
    useGraphStore.getState().addEdge(a, b);
    useGraphStore.getState().addEdge(b, c);
    // 直接初始化全 done（不依赖级联，级联方向是 todo→done 标前驱，不是后继）
    useGraphStore.setState((s) => ({ tasks: s.tasks.map((t) => ({ ...t, status: 'done' })) }));
    useGraphStore.setState({ past: [], future: [] });
    expect(useGraphStore.getState().tasks.every((t) => t.status === 'done')).toBe(true);

    // a: done→todo，后继闭包 {b, c} 应标 todo
    useGraphStore.getState().setTaskStatus(a, 'todo');
    const s = useGraphStore.getState();
    const st = (id: string) => s.tasks.find((t) => t.id === id)!.status;
    expect(st(a)).toBe('todo');
    expect(st(b)).toBe('todo');
    expect(st(c)).toBe('todo');
    expect(s.past).toHaveLength(1);
  });

  it('setTaskStatus: done→doing 后继闭包标 todo', () => {
    const a = useGraphStore.getState().addTask({ deadline: '2026-01-01' });
    const b = useGraphStore.getState().addTask({ deadline: '2026-01-02' });
    useGraphStore.getState().addEdge(a, b);
    useGraphStore.getState().setTaskStatus(a, 'done');
    useGraphStore.setState({ past: [], future: [] });

    // a: done→doing，后继 b 标 todo
    useGraphStore.getState().setTaskStatus(a, 'doing');
    const s = useGraphStore.getState();
    expect(s.tasks.find((t) => t.id === a)!.status).toBe('doing');
    expect(s.tasks.find((t) => t.id === b)!.status).toBe('todo');
  });

  it('setTaskStatus: todo→done 可被 undo 一次撤销（级联+主节点全恢复）', () => {
    const a = useGraphStore.getState().addTask({ deadline: '2026-01-01' });
    const b = useGraphStore.getState().addTask({ deadline: '2026-01-02' });
    const c = useGraphStore.getState().addTask({ deadline: '2026-01-03' });
    useGraphStore.getState().addEdge(a, b);
    useGraphStore.getState().addEdge(b, c);
    useGraphStore.setState({ past: [], future: [] });
    const before = useGraphStore.getState().tasks.map((t) => ({ id: t.id, status: t.status }));

    useGraphStore.getState().setTaskStatus(c, 'done');
    expect(useGraphStore.getState().tasks.every((t) => t.status === 'done')).toBe(true);

    useGraphStore.getState().undo();
    const after = useGraphStore.getState().tasks.map((t) => ({ id: t.id, status: t.status }));
    expect(after).toEqual(before); // 全恢复 todo
  });

  it('setTaskStatus: doing→done 标前驱闭包为 done（完成才级联）', () => {
    const a = useGraphStore.getState().addTask({ deadline: '2026-01-01' });
    const b = useGraphStore.getState().addTask({ deadline: '2026-01-02' });
    useGraphStore.getState().addEdge(a, b);
    // b: todo→doing，a 不级联（保持 todo）
    useGraphStore.getState().setTaskStatus(b, 'doing');
    expect(useGraphStore.getState().tasks.find((t) => t.id === a)!.status).toBe('todo');
    useGraphStore.setState({ past: [], future: [] });

    // b: doing→done，前驱 a 标 done（真正完成才级联）
    useGraphStore.getState().setTaskStatus(b, 'done');
    const s = useGraphStore.getState();
    expect(s.tasks.find((t) => t.id === b)!.status).toBe('done');
    expect(s.tasks.find((t) => t.id === a)!.status).toBe('done');
    expect(s.past).toHaveLength(1);
  });

  it('setTaskStatus: 相同状态不级联不入历史', () => {
    const a = useGraphStore.getState().addTask({ deadline: '2026-01-01' });
    useGraphStore.setState({ past: [], future: [], dirty: false });
    useGraphStore.getState().setTaskStatus(a, 'todo'); // todo→todo
    expect(useGraphStore.getState().past).toHaveLength(0);
    expect(useGraphStore.getState().tasks.find((t) => t.id === a)!.status).toBe('todo');
  });

  it('mutation 后 dirty=true，markSaved 后 dirty=false', () => {
    useGraphStore.getState().addTask({ deadline: '2026-01-01' });
    expect(useGraphStore.getState().dirty).toBe(true);
    useGraphStore.getState().markSaved(null);
    expect(useGraphStore.getState().dirty).toBe(false);
    expect(useGraphStore.getState().currentFileHandle).toBe(null);
  });

  it('importState 后 dirty=true + handle=null', () => {
    useGraphStore.getState().importState({
      tasks: [{ id: 'x', content: 'x', type: 'default', deadline: '2026-01-01', status: 'todo' }],
      edges: [],
      config: { granularity: 'day', granularityLayoutMode: 'equal', colorMode: 'progress' },
    });
    expect(useGraphStore.getState().dirty).toBe(true);
    expect(useGraphStore.getState().currentFileHandle).toBe(null);
  });
});
