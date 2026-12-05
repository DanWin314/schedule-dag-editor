import type { DepEdge } from '../types';
import { getInDegree, getOutDegree } from '../layout/depth';

export interface DeleteReconnectResult {
  edgesToRemove: string[];
  edgesToAdd: { source: string; target: string }[];
  danglingPredecessors: string[];
  danglingSuccessors: string[];
  autoReconnected: boolean;
}

export function computeDeleteReconnect(
  taskId: string,
  edges: DepEdge[],
): DeleteReconnectResult {
  const inDeg = getInDegree(taskId, edges);
  const outDeg = getOutDegree(taskId, edges);

  const connectedEdges = edges.filter((e) => e.source === taskId || e.target === taskId);
  const edgesToRemove = connectedEdges.map((e) => e.id);

  const predecessors = edges.filter((e) => e.target === taskId).map((e) => e.source);
  const successors = edges.filter((e) => e.source === taskId).map((e) => e.target);

  if (inDeg === 1 && outDeg === 1) {
    const pred = predecessors[0];
    const succ = successors[0];
    if (pred !== succ) {
      return {
        edgesToRemove,
        edgesToAdd: [{ source: pred, target: succ }],
        danglingPredecessors: [],
        danglingSuccessors: [],
        autoReconnected: true,
      };
    }
  }

  return {
    edgesToRemove,
    edgesToAdd: [],
    danglingPredecessors: predecessors,
    danglingSuccessors: successors,
    autoReconnected: false,
  };
}
