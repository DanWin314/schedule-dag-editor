import { describe, it, expect } from 'vitest';
import type { Task, DepEdge } from '../types';
import {
  serializeSelection,
  parseClipboardPayload,
  computePasteDeadlines,
  findUniqueRootIndex,
  planSingleRootPaste,
  NODES_CLIPBOARD_KIND,
  NODES_CLIPBOARD_VERSION,
  type ClipboardPayload,
} from './graphClipboard';

function makeTask(id: string, deadline: string, content = id): Task {
  return { id, content, type: 'default', deadline, status: 'todo' };
}
function makeEdge(source: string, target: string): DepEdge {
  return { id: `${source}->${target}`, source, target };
}

describe('serializeSelection', () => {
  it('多选：保留拓扑（仅内部边）与相对完成时间偏移', () => {
    const tasks = [
      makeTask('a', '2026-01-01T00:00:00.000Z'),
      makeTask('b', '2026-01-03T00:00:00.000Z'),
      makeTask('c', '2026-01-05T00:00:00.000Z'),
    ];
    const edges = [makeEdge('a', 'b'), makeEdge('b', 'c'), makeEdge('a', 'c')];
    const payload = serializeSelection(tasks, edges, ['a', 'c']);
    expect(payload).not.toBeNull();
    expect(payload!.kind).toBe(NODES_CLIPBOARD_KIND);
    expect(payload!.version).toBe(NODES_CLIPBOARD_VERSION);
    expect(payload!.nodes.map((n) => n.content)).toEqual(['a', 'c']);
    expect(payload!.nodes.map((n) => n.deadlineOffsetMs)).toEqual([0, 4 * 86400000]);
    // b 未选中，a->b、b->c 不复制；a->c 复制为下标 0 -> 1
    expect(payload!.edges).toEqual([{ source: 0, target: 1 }]);
  });

  it('单节点：nodes 长度为 1，edges 为空', () => {
    const tasks = [makeTask('a', '2026-01-01T00:00:00.000Z', '写周报')];
    const payload = serializeSelection(tasks, [], ['a']);
    expect(payload!.nodes).toEqual([
      { content: '写周报', type: 'default', status: 'todo', deadlineOffsetMs: 0 },
    ]);
    expect(payload!.edges).toEqual([]);
  });

  it('保留 status / type / intraLayerOrder', () => {
    const tasks: Task[] = [
      { id: 'a', content: 'A', type: '工作', status: 'done', deadline: '2026-01-01T00:00:00.000Z', intraLayerOrder: 2 },
    ];
    const payload = serializeSelection(tasks, [], ['a']);
    expect(payload!.nodes[0]).toMatchObject({
      content: 'A',
      type: '工作',
      status: 'done',
      intraLayerOrder: 2,
    });
  });

  it('空选择返回 null', () => {
    expect(serializeSelection([makeTask('a', '2026-01-01T00:00:00.000Z')], [], [])).toBeNull();
  });
});

describe('parseClipboardPayload', () => {
  const valid: ClipboardPayload = {
    kind: NODES_CLIPBOARD_KIND,
    version: NODES_CLIPBOARD_VERSION,
    nodes: [
      { content: 'a', type: 'default', status: 'todo', deadlineOffsetMs: 0 },
      { content: 'b', type: 'default', status: 'doing', deadlineOffsetMs: 1000 },
    ],
    edges: [{ source: 0, target: 1 }],
  };

  it('合法 payload 往返解析成功', () => {
    expect(parseClipboardPayload(JSON.stringify(valid))).toEqual(valid);
  });

  it('普通文本/非法 JSON 返回 null', () => {
    expect(parseClipboardPayload('hello')).toBeNull();
    expect(parseClipboardPayload('{')).toBeNull();
    expect(parseClipboardPayload('null')).toBeNull();
  });

  it('kind / version 不匹配返回 null', () => {
    expect(parseClipboardPayload(JSON.stringify({ ...valid, kind: 'other' }))).toBeNull();
    expect(parseClipboardPayload(JSON.stringify({ ...valid, version: 2 }))).toBeNull();
  });

  it('节点字段非法返回 null', () => {
    expect(parseClipboardPayload(JSON.stringify({ ...valid, nodes: [] }))).toBeNull();
    expect(
      parseClipboardPayload(
        JSON.stringify({ ...valid, nodes: [{ content: 'a', type: 'default', status: 'bad', deadlineOffsetMs: 0 }] }),
      ),
    ).toBeNull();
    expect(
      parseClipboardPayload(
        JSON.stringify({ ...valid, nodes: [{ content: 'a', type: 'default', status: 'todo', deadlineOffsetMs: -1 }] }),
      ),
    ).toBeNull();
    expect(
      parseClipboardPayload(
        JSON.stringify({ ...valid, nodes: [{ content: 'a', type: 'default', status: 'todo' }] }),
      ),
    ).toBeNull();
  });

  it('边下标越界 / 自环 / 成环返回 null', () => {
    expect(parseClipboardPayload(JSON.stringify({ ...valid, edges: [{ source: 0, target: 5 }] }))).toBeNull();
    expect(parseClipboardPayload(JSON.stringify({ ...valid, edges: [{ source: 0, target: 0 }] }))).toBeNull();
    const cyclic = { ...valid, edges: [{ source: 0, target: 1 }, { source: 1, target: 0 }] };
    expect(parseClipboardPayload(JSON.stringify(cyclic))).toBeNull();
  });
});

describe('computePasteDeadlines', () => {
  it('以锚点作为最早节点 deadline，保持相对偏移', () => {
    const payload: ClipboardPayload = {
      kind: NODES_CLIPBOARD_KIND,
      version: NODES_CLIPBOARD_VERSION,
      nodes: [
        { content: 'a', type: 'default', status: 'todo', deadlineOffsetMs: 0 },
        { content: 'b', type: 'default', status: 'todo', deadlineOffsetMs: 2 * 86400000 },
      ],
      edges: [],
    };
    const deadlines = computePasteDeadlines(payload, '2026-02-01T00:00:00.000Z');
    expect(deadlines).toEqual(['2026-02-01T00:00:00.000Z', '2026-02-03T00:00:00.000Z']);
  });

  it('非法锚点返回空数组', () => {
    const payload: ClipboardPayload = {
      kind: NODES_CLIPBOARD_KIND,
      version: NODES_CLIPBOARD_VERSION,
      nodes: [{ content: 'a', type: 'default', status: 'todo', deadlineOffsetMs: 0 }],
      edges: [],
    };
    expect(computePasteDeadlines(payload, 'not-a-date')).toEqual([]);
  });
});

describe('findUniqueRootIndex（唯一出度为 0 的根）', () => {
  function payload(nodeCount: number, edges: [number, number][], offsets: number[] = []): ClipboardPayload {
    return {
      kind: NODES_CLIPBOARD_KIND,
      version: NODES_CLIPBOARD_VERSION,
      nodes: Array.from({ length: nodeCount }, (_, i) => ({
        content: `n${i}`,
        type: 'default',
        status: 'todo',
        deadlineOffsetMs: offsets[i] ?? i * 86400000,
      })),
      edges: edges.map(([source, target]) => ({ source, target })),
    };
  }

  it('单节点：唯一根为下标 0', () => {
    expect(findUniqueRootIndex(payload(1, []))).toBe(0);
  });

  it('链 a→b→c：唯一根为末端 c（下标 2）', () => {
    expect(findUniqueRootIndex(payload(3, [[0, 1], [1, 2]]))).toBe(2);
  });

  it('分叉 a→b, a→c：两个出度为 0 的节点 → null', () => {
    expect(findUniqueRootIndex(payload(3, [[0, 1], [0, 2]]))).toBeNull();
  });

  it('两个不相连的节点：两个根 → null', () => {
    expect(findUniqueRootIndex(payload(2, []))).toBeNull();
  });

  it('汇聚 a→c, b→c：唯一根 c', () => {
    expect(findUniqueRootIndex(payload(3, [[0, 2], [1, 2]]))).toBe(2);
  });
});

describe('planSingleRootPaste（唯一根粘贴为选中节点的前驱）', () => {
  const chain: ClipboardPayload = {
    kind: NODES_CLIPBOARD_KIND,
    version: NODES_CLIPBOARD_VERSION,
    nodes: [
      { content: 'a', type: 'default', status: 'todo', deadlineOffsetMs: 0 },
      { content: 'b', type: 'default', status: 'todo', deadlineOffsetMs: 2 * 86400000 },
    ],
    edges: [{ source: 0, target: 1 }],
  };

  it('根（b）落在目标 deadline，整组按相对偏移前推', () => {
    const targetDeadline = '2026-02-05T00:00:00.000Z';
    const plan = planSingleRootPaste(chain, targetDeadline);
    expect(plan).not.toBeNull();
    expect(plan!.rootIndex).toBe(1);
    const deadlines = computePasteDeadlines(chain, plan!.anchorDeadline);
    // a 比根早 2 天；根恰好等于目标节点 deadline（ddl 相等允许）
    expect(deadlines).toEqual(['2026-02-03T00:00:00.000Z', targetDeadline]);
  });

  it('单节点剪切板：根 deadline = 目标 deadline', () => {
    const single: ClipboardPayload = {
      kind: NODES_CLIPBOARD_KIND,
      version: NODES_CLIPBOARD_VERSION,
      nodes: [{ content: 'x', type: 'default', status: 'todo', deadlineOffsetMs: 0 }],
      edges: [],
    };
    const targetDeadline = '2026-03-01T12:00:00.000Z';
    const plan = planSingleRootPaste(single, targetDeadline);
    expect(plan!.rootIndex).toBe(0);
    expect(computePasteDeadlines(single, plan!.anchorDeadline)).toEqual([targetDeadline]);
  });

  it('多个根时不启用特例（返回 null）', () => {
    const twoRoots: ClipboardPayload = {
      kind: NODES_CLIPBOARD_KIND,
      version: NODES_CLIPBOARD_VERSION,
      nodes: [
        { content: 'a', type: 'default', status: 'todo', deadlineOffsetMs: 0 },
        { content: 'b', type: 'default', status: 'todo', deadlineOffsetMs: 0 },
      ],
      edges: [],
    };
    expect(planSingleRootPaste(twoRoots, '2026-02-05T00:00:00.000Z')).toBeNull();
  });

  it('目标 deadline 非法返回 null', () => {
    expect(planSingleRootPaste(chain, 'not-a-date')).toBeNull();
  });
});
