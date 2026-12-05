import { describe, it, expect } from 'vitest';
import {
  deadlineToCellIndex,
  buildGridCells,
  advanceCellStart,
  earlierCellDeadline,
  laterCellDeadline,
  getCellLabel,
  getGranularityStart,
} from './granularity';
import type { GranularityKind } from '../types';

// 用本地时间构造日期，避免时区影响 getHours()
function at(year: number, month: number, day: number, hour: number, minute = 0): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}
function atISO(year: number, month: number, day: number, hour: number, minute = 0): string {
  return at(year, month, day, hour, minute).toISOString();
}

const G3H: GranularityKind = '3h';

describe('3h 粒度 cell 映射（一格 = 一个 slot）', () => {
  it('同一天三个 slot 映射到 0/1/2', () => {
    const origin = at(2026, 1, 1, 9, 0); // 上午 9:00 作为 origin 的 cell 0
    expect(deadlineToCellIndex(atISO(2026, 1, 1, 10, 0), G3H, origin)).toBe(0); // 上午
    expect(deadlineToCellIndex(atISO(2026, 1, 1, 15, 0), G3H, origin)).toBe(1); // 下午
    expect(deadlineToCellIndex(atISO(2026, 1, 1, 19, 0), G3H, origin)).toBe(2); // 晚上
  });

  it('跨天 slot 映射累加 dayDiff*3', () => {
    const origin = at(2026, 1, 1, 9, 0);
    expect(deadlineToCellIndex(atISO(2026, 1, 2, 10, 0), G3H, origin)).toBe(3); // 次日 上午 = cell 3
    expect(deadlineToCellIndex(atISO(2026, 1, 2, 19, 0), G3H, origin)).toBe(5); // 次日 晚上 = cell 5
    expect(deadlineToCellIndex(atISO(2026, 1, 3, 14, 0), G3H, origin)).toBe(7); // 第三天 下午 = cell 7
  });

  it('午夜（off-slot 0 时）clamp 到当天上午，不再塌缩到 cell 0', () => {
    // 这是原 bug 的回归场景：两个午夜 ddl 在不同天应映射到不同 cell
    const origin = at(2026, 1, 1, 0, 0);
    expect(deadlineToCellIndex(atISO(2026, 1, 1, 0, 0), G3H, origin)).toBe(0); // 当天上午
    expect(deadlineToCellIndex(atISO(2026, 1, 2, 0, 0), G3H, origin)).toBe(3); // 次日上午 = cell 3
    expect(deadlineToCellIndex(atISO(2026, 1, 3, 0, 0), G3H, origin)).toBe(6); // 第三天上午 = cell 6
  });

  it('间隙小时（12-14 / 17-18 / 21-24）向前 clamp 到下一个 slot', () => {
    const origin = at(2026, 1, 1, 9, 0);
    expect(deadlineToCellIndex(atISO(2026, 1, 1, 13, 0), G3H, origin)).toBe(1); // 12-14 → 下午
    expect(deadlineToCellIndex(atISO(2026, 1, 1, 17, 30), G3H, origin)).toBe(2); // 17-18 → 晚上
    expect(deadlineToCellIndex(atISO(2026, 1, 1, 23, 0), G3H, origin)).toBe(3); // 21-24 → 次日 上午
  });
});

describe('3h 粒度 advanceCellStart', () => {
  it('上午 → 下午 → 晚上 → 次日 上午', () => {
    expect(advanceCellStart(at(2026, 1, 1, 9, 0), G3H)).toEqual(at(2026, 1, 1, 14, 0));
    expect(advanceCellStart(at(2026, 1, 1, 14, 0), G3H)).toEqual(at(2026, 1, 1, 18, 0));
    expect(advanceCellStart(at(2026, 1, 1, 18, 0), G3H)).toEqual(at(2026, 1, 2, 9, 0));
  });
});

describe('3h 粒度 earlier/laterCellDeadline', () => {
  it('earlier：上午 → 前一天 晚上；晚上 → 当天 下午', () => {
    expect(new Date(earlierCellDeadline(atISO(2026, 1, 2, 10, 0), G3H))).toEqual(at(2026, 1, 1, 18, 0));
    expect(new Date(earlierCellDeadline(atISO(2026, 1, 1, 19, 0), G3H))).toEqual(at(2026, 1, 1, 14, 0));
  });
  it('later：上午 → 下午；晚上 → 次日 上午', () => {
    expect(new Date(laterCellDeadline(atISO(2026, 1, 1, 10, 0), G3H))).toEqual(at(2026, 1, 1, 14, 0));
    expect(new Date(laterCellDeadline(atISO(2026, 1, 1, 19, 0), G3H))).toEqual(at(2026, 1, 2, 9, 0));
  });
  it('午夜（off-slot）earlier clamp 一致', () => {
    // 午夜 clamp 到当天上午，earlier = 前一天 晚上
    expect(new Date(earlierCellDeadline(atISO(2026, 1, 2, 0, 0), G3H))).toEqual(at(2026, 1, 1, 18, 0));
  });
});

describe('3h 粒度 buildGridCells', () => {
  it('生成的 cell 按 slot 切分（每天 3 格），含 slot label', () => {
    const origin = at(2026, 1, 1, 9, 0);
    const cells = buildGridCells(origin, G3H, 6);
    expect(cells).toHaveLength(6);
    expect(cells[0].start).toEqual(at(2026, 1, 1, 9, 0));  // 上午
    expect(cells[1].start).toEqual(at(2026, 1, 1, 14, 0)); // 下午
    expect(cells[2].start).toEqual(at(2026, 1, 1, 18, 0)); // 晚上
    expect(cells[3].start).toEqual(at(2026, 1, 2, 9, 0));  // 次日 上午
    expect(cells[0].label).toContain('上午');
    expect(cells[1].label).toContain('下午');
    expect(cells[2].label).toContain('晚上');
  });
});

describe('3h 粒度 getCellLabel / getGranularityStart', () => {
  it('cell label 包含 slot 名', () => {
    expect(getCellLabel(at(2026, 1, 1, 9, 0), G3H)).toContain('上午');
    expect(getCellLabel(at(2026, 1, 1, 14, 0), G3H)).toContain('下午');
    expect(getCellLabel(at(2026, 1, 1, 18, 0), G3H)).toContain('晚上');
  });
  it('getGranularityStart 把午夜 clamp 到当天上午 9:00', () => {
    expect(getGranularityStart(at(2026, 1, 1, 0, 0), G3H)).toEqual(at(2026, 1, 1, 9, 0));
    expect(getGranularityStart(at(2026, 1, 1, 13, 0), G3H)).toEqual(at(2026, 1, 1, 14, 0));
  });
});

// 回归：原 bug 场景 —— 两个午夜 ddl（相隔 1 天）必须映射到不同 cell，
// 否则同 cell → 同 X 列 → 上下堆叠（用户报告的「上下关系」bug）
describe('3h 粒度回归：原「上下关系」bug', () => {
  it('父节点 ddl=cell起始（午夜 clamp 到上午），新前驱 ddl=前一天上午 → 不同 cell', () => {
    // 模拟用户场景：父 ddl = 2026-11-30T16:00Z（= 12-01 当地午夜），
    // 新前驱 ddl = earlierCellDeadline = 2026-11-29T16:00Z（= 11-30 当地午夜）
    // origin = min = 11-30 当地午夜
    const origin = at(2026, 11, 30, 0, 0); // 11-30 午夜作为 origin 的当天
    const parentCell = deadlineToCellIndex(atISO(2026, 12, 1, 0, 0), G3H, origin);
    const newPredCell = deadlineToCellIndex(atISO(2026, 11, 30, 0, 0), G3H, origin);
    expect(newPredCell).not.toBe(parentCell);
    expect(parentCell).toBeGreaterThan(newPredCell); // 前驱在更左（更早）
  });
});
