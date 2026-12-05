import type { GroupTemplate } from '../types';

export type { GroupTemplate } from '../types';

export function expandTemplate(_template: GroupTemplate, _anchorDeadline: string): { tasks: { content: string; type: string; deadline: string }[]; edges: { from: string; to: string }[] } {
  throw new Error('expandTemplate: not implemented (节点组模板 §12.3 接口预留)');
}

export function getBuiltinTemplates(): GroupTemplate[] {
  return [];
}
