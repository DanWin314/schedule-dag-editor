import type { ReactFlowInstance } from '@xyflow/react';

// shortcuts.ts 在 ReactFlowProvider 内但不在 EditorCanvas 内，需通过 singleton ref 访问 reactFlow 实例。
// EditorCanvas 在 mount 时调用 setReactFlowInstance 注入，unmount 时清空。
let instance: ReactFlowInstance | null = null;

export function setReactFlowInstance(i: ReactFlowInstance | null): void {
  instance = i;
}

export function getReactFlowInstance(): ReactFlowInstance | null {
  return instance;
}

// 清除 React Flow 内部选中态（节点+边）。
// setNodes/setEdges 会触发 onNodesChange/onEdgesChange → applyNodeChanges/applyEdgeChanges → setRfNodes/setRfEdges，
// 选中态在 local state 中被清除（controlled 模式下 internal 与 prop 保持一致，无振荡）。
export function clearReactFlowSelection(): void {
  const i = instance;
  if (!i) return;
  i.setNodes((nds) => nds.map((n) => ({ ...n, selected: false })));
  i.setEdges((eds) => eds.map((e) => ({ ...e, selected: false })));
}
