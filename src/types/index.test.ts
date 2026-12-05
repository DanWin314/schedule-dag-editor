import { describe, it, expect } from 'vitest';
import {
  TaskStatus,
  GranularityKind,
  ColorMode,
  GRANULARITY_3H_SLOTS,
} from '../types';

describe('types', () => {
  it('TaskStatus 包含 todo/doing/done', () => {
    const s: TaskStatus[] = ['todo', 'doing', 'done'];
    expect(s).toHaveLength(3);
  });

  it('GranularityKind 包含 3h/day/week', () => {
    const g: GranularityKind[] = ['3h', 'day', 'week'];
    expect(g).toHaveLength(3);
  });

  it('ColorMode 包含四种模式', () => {
    const c: ColorMode[] = ['progress', 'dependency', 'type', 'complexity'];
    expect(c).toHaveLength(4);
  });

  it('3h 粒度时段定义正确', () => {
    expect(GRANULARITY_3H_SLOTS).toHaveLength(3);
    expect(GRANULARITY_3H_SLOTS[0].label).toBe('上午');
    expect(GRANULARITY_3H_SLOTS[1].label).toBe('下午');
    expect(GRANULARITY_3H_SLOTS[2].label).toBe('晚上');
  });
});
