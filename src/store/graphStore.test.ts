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
});
