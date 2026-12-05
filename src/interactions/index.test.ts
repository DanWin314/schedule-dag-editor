import { describe, it, expect, beforeEach } from 'vitest';
import { useAdjustInteractions } from './index';
import { useGraphStore } from '../store/graphStore';

describe('moveDeadlineWithCascade', () => {
  beforeEach(() => {
    useGraphStore.setState({
      tasks: [],
      edges: [],
      focusId: null,
      deleteMode: false,
      danglingNodeIds: [],
      past: [],
      future: [],
      config: { granularity: 'day', granularityLayoutMode: 'equal', colorMode: 'progress' },
    });
  });

  it('前驱违规拒绝前移，store 不变更且不污染历史', () => {
    const a = useGraphStore.getState().addTask({ deadline: '2026-01-05T00:00:00.000Z' });
    const b = useGraphStore.getState().addTask({ deadline: '2026-01-10T00:00:00.000Z' });
    useGraphStore.getState().addEdge(a, b);
    useGraphStore.setState({ past: [], future: [] });

    const { moveDeadlineWithCascade } = useAdjustInteractions();
    const r = moveDeadlineWithCascade(b, '2026-01-03T00:00:00.000Z');
    expect(r.ok).toBe(false);
    expect(useGraphStore.getState().tasks.find((t) => t.id === b)!.deadline).toBe('2026-01-10T00:00:00.000Z');
    // validate 失败路径不产生历史（懒记录的 batch 在无 mutation 时不入栈）
    expect(useGraphStore.getState().past.length).toBe(0);
  });

  it('后移后继级联抬升 + 单条历史', () => {
    const a = useGraphStore.getState().addTask({ deadline: '2026-01-01T00:00:00.000Z' });
    const b = useGraphStore.getState().addTask({ deadline: '2026-01-03T00:00:00.000Z' });
    useGraphStore.getState().addEdge(a, b);
    useGraphStore.setState({ past: [], future: [] });

    const { moveDeadlineWithCascade } = useAdjustInteractions();
    const r = moveDeadlineWithCascade(a, '2026-01-06T00:00:00.000Z');
    expect(r.ok).toBe(true);
    expect(
      new Date(useGraphStore.getState().tasks.find((t) => t.id === b)!.deadline).getTime(),
    ).toBeGreaterThanOrEqual(new Date('2026-01-06T00:00:00.000Z').getTime());
    // batch 把 a 的 move + b 的 cascade 合并为单条历史
    expect(useGraphStore.getState().past.length).toBe(1);
  });

  it('多前驱汇聚被反复抬升', () => {
    // a→c, a→b→c，a 抬到 1-10，b 和 c 都应被抬到 >= 1-10
    const a = useGraphStore.getState().addTask({ deadline: '2026-01-01T00:00:00.000Z' });
    const b = useGraphStore.getState().addTask({ deadline: '2026-01-02T00:00:00.000Z' });
    const c = useGraphStore.getState().addTask({ deadline: '2026-01-03T00:00:00.000Z' });
    useGraphStore.getState().addEdge(a, c);
    useGraphStore.getState().addEdge(a, b);
    useGraphStore.getState().addEdge(b, c);

    const { moveDeadlineWithCascade } = useAdjustInteractions();
    const r = moveDeadlineWithCascade(a, '2026-01-10T00:00:00.000Z');
    expect(r.ok).toBe(true);
    const bd = new Date(useGraphStore.getState().tasks.find((t) => t.id === b)!.deadline).getTime();
    const cd = new Date(useGraphStore.getState().tasks.find((t) => t.id === c)!.deadline).getTime();
    expect(bd).toBeGreaterThanOrEqual(new Date('2026-01-10T00:00:00.000Z').getTime());
    expect(cd).toBeGreaterThanOrEqual(new Date('2026-01-10T00:00:00.000Z').getTime());
  });
});
