import {
  startOfWeek,
  startOfDay,
  addDays,
  addWeeks,
  format,
} from 'date-fns';
import { zhCN } from 'date-fns/locale';
import type { GranularityKind, GridCell } from '../types';
import { GRANULARITY_3H_SLOTS, WEEK_STARTS_ON } from '../types';

// 3h 粒度：一格 = 一个 slot（上午/下午/晚上），每天 3 格。
// cell 索引 = dayDiff * 3 + slotIndex（相对 origin 当天）。
// 跨 slot 间隙（0-9 / 12-14 / 17-18 / 21-24）向前 clamp 到下一个 slot；
// 21-24 clamp 到次日 上午。

function get3hSlotForHour(hour: number): number {
  for (let i = 0; i < GRANULARITY_3H_SLOTS.length; i++) {
    const slot = GRANULARITY_3H_SLOTS[i];
    if (hour >= slot.startHour && hour < slot.endHour) return i;
  }
  return -1;
}

// 将任意 date 向前 clamp 到其所属 slot 的起始（用于 cell 起始/归属计算）。
// 0-9 → 当天 上午；12-14 → 当天 下午；17-18 → 当天 晚上；21-24 → 次日 上午。
function get3hSlotStartClamped(date: Date): { dayBase: Date; slotIndex: number } {
  const dayBase = startOfDay(date);
  const hour = date.getHours();
  const inSlot = get3hSlotForHour(hour);
  if (inSlot >= 0) return { dayBase, slotIndex: inSlot };
  if (hour < GRANULARITY_3H_SLOTS[0].startHour) return { dayBase, slotIndex: 0 };
  if (hour < GRANULARITY_3H_SLOTS[1].startHour) return { dayBase, slotIndex: 1 };
  if (hour < GRANULARITY_3H_SLOTS[2].startHour) return { dayBase, slotIndex: 2 };
  return { dayBase: addDays(dayBase, 1), slotIndex: 0 };
}

// 给定一个 slot 起始时间，返回下一个 slot 起始时间（用于 buildGridCells 推进）。
function get3hNextSlotStart(slotStart: Date): Date {
  const hour = slotStart.getHours();
  const dayBase = startOfDay(slotStart);
  if (hour === GRANULARITY_3H_SLOTS[0].startHour) {
    const next = new Date(dayBase); next.setHours(GRANULARITY_3H_SLOTS[1].startHour, 0, 0, 0); return next;
  }
  if (hour === GRANULARITY_3H_SLOTS[1].startHour) {
    const next = new Date(dayBase); next.setHours(GRANULARITY_3H_SLOTS[2].startHour, 0, 0, 0); return next;
  }
  // 18:00 → 次日 09:00
  const next = addDays(dayBase, 1); next.setHours(GRANULARITY_3H_SLOTS[0].startHour, 0, 0, 0); return next;
}

// 给定任意 date，返回其所属 cell 的起始时间（向前 clamp）。
function get3hCellStart(date: Date): Date {
  const { dayBase, slotIndex } = get3hSlotStartClamped(date);
  const start = new Date(dayBase);
  start.setHours(GRANULARITY_3H_SLOTS[slotIndex].startHour, 0, 0, 0);
  return start;
}

// 返回 date 所属 cell 的前一个 cell 的起始时间（用于 earlierCellDeadline）。
function get3hPreviousCellStart(date: Date): Date {
  const { dayBase, slotIndex } = get3hSlotStartClamped(date);
  if (slotIndex > 0) {
    const prev = new Date(dayBase);
    prev.setHours(GRANULARITY_3H_SLOTS[slotIndex - 1].startHour, 0, 0, 0);
    return prev;
  }
  // slotIndex 0 (上午) → 前一天 晚上
  const prev = addDays(dayBase, -1);
  prev.setHours(GRANULARITY_3H_SLOTS[2].startHour, 0, 0, 0);
  return prev;
}

// 返回 date 所属 cell 的后一个 cell 的起始时间（用于 laterCellDeadline）。
function get3hNextCellStart(date: Date): Date {
  const { dayBase, slotIndex } = get3hSlotStartClamped(date);
  if (slotIndex < GRANULARITY_3H_SLOTS.length - 1) {
    const next = new Date(dayBase);
    next.setHours(GRANULARITY_3H_SLOTS[slotIndex + 1].startHour, 0, 0, 0);
    return next;
  }
  // slotIndex 2 (晚上) → 次日 上午
  const next = addDays(dayBase, 1);
  next.setHours(GRANULARITY_3H_SLOTS[0].startHour, 0, 0, 0);
  return next;
}

export function getGranularityStart(date: Date, granularity: GranularityKind): Date {
  switch (granularity) {
    case '3h':
      return get3hCellStart(date);
    case 'day':
      return startOfDay(date);
    case 'week':
      return startOfWeek(date, { weekStartsOn: WEEK_STARTS_ON });
  }
}

export function getGranularityStep(granularity: GranularityKind): Date {
  const base = new Date(0);
  switch (granularity) {
    case '3h':
      return addDays(base, 1);
    case 'day':
      return addDays(base, 1);
    case 'week':
      return addWeeks(base, 1);
  }
}

export function advanceCellStart(start: Date, granularity: GranularityKind): Date {
  switch (granularity) {
    case '3h':
      return get3hNextSlotStart(start);
    case 'day':
      return addDays(start, 1);
    case 'week':
      return addWeeks(start, 1);
  }
}

export function getCellLabel(start: Date, granularity: GranularityKind): string {
  switch (granularity) {
    case '3h': {
      const slotIdx = get3hSlotForHour(start.getHours());
      const slotLabel = slotIdx >= 0 ? GRANULARITY_3H_SLOTS[slotIdx].label : GRANULARITY_3H_SLOTS[0].label;
      return `${format(start, 'M/d', { locale: zhCN })} ${slotLabel}`;
    }
    case 'day':
      return format(start, 'M/d EEE', { locale: zhCN });
    case 'week':
      return format(start, 'M/d 起', { locale: zhCN });
  }
}

export function deadlineToCellIndex(
  deadline: string | Date,
  granularity: GranularityKind,
  origin: Date,
): number {
  const d = typeof deadline === 'string' ? new Date(deadline) : deadline;

  switch (granularity) {
    case '3h': {
      const originDay = startOfDay(origin);
      const { dayBase, slotIndex } = get3hSlotStartClamped(d);
      const dayDiff = Math.floor((dayBase.getTime() - originDay.getTime()) / 86400000);
      return Math.max(0, dayDiff * 3 + slotIndex);
    }
    case 'day': {
      const dayDiff = Math.floor((startOfDay(d).getTime() - startOfDay(origin).getTime()) / 86400000);
      return Math.max(0, dayDiff);
    }
    case 'week': {
      const weekOrigin = startOfWeek(origin, { weekStartsOn: WEEK_STARTS_ON });
      const weekDate = startOfWeek(d, { weekStartsOn: WEEK_STARTS_ON });
      const weekDiff = Math.floor((weekDate.getTime() - weekOrigin.getTime()) / (7 * 86400000));
      return Math.max(0, weekDiff);
    }
  }
}

export function get3hSlotIndex(hour: number): number {
  return get3hSlotForHour(hour);
}

export function get3hSlotLabel(hour: number): string {
  const idx = get3hSlotForHour(hour);
  if (idx < 0) {
    // 跨 slot 间隙：向前 clamp 到下一个 slot 的标签
    if (hour < GRANULARITY_3H_SLOTS[0].startHour) return GRANULARITY_3H_SLOTS[0].label;
    if (hour < GRANULARITY_3H_SLOTS[1].startHour) return GRANULARITY_3H_SLOTS[1].label;
    if (hour < GRANULARITY_3H_SLOTS[2].startHour) return GRANULARITY_3H_SLOTS[2].label;
    return GRANULARITY_3H_SLOTS[0].label;
  }
  return GRANULARITY_3H_SLOTS[idx].label;
}

export function buildGridCells(
  origin: Date,
  granularity: GranularityKind,
  count: number,
): GridCell[] {
  const cells: GridCell[] = [];
  let current = getGranularityStart(origin, granularity);
  for (let i = 0; i < count; i++) {
    const next = advanceCellStart(current, granularity);
    cells.push({
      index: i,
      start: new Date(current),
      end: new Date(next.getTime() - 1),
      label: getCellLabel(current, granularity),
    });
    current = next;
  }
  return cells;
}

export function getOriginDate(deadlines: (string | Date)[]): Date {
  if (deadlines.length === 0) return startOfDay(new Date());
  const dates = deadlines.map((d) => new Date(d));
  const min = new Date(Math.min(...dates.map((d) => d.getTime())));
  return startOfDay(min);
}

export function earlierCellDeadline(deadline: string, granularity: GranularityKind): string {
  const d = new Date(deadline);
  switch (granularity) {
    case '3h':
      return get3hPreviousCellStart(d).toISOString();
    case 'day':
      return addDays(d, -1).toISOString();
    case 'week':
      return addWeeks(d, -1).toISOString();
  }
}

export function laterCellDeadline(deadline: string, granularity: GranularityKind): string {
  const d = new Date(deadline);
  switch (granularity) {
    case '3h':
      return get3hNextCellStart(d).toISOString();
    case 'day':
      return addDays(d, 1).toISOString();
    case 'week':
      return addWeeks(d, 1).toISOString();
  }
}

export function formatDeadlineForDisplay(
  deadline: string,
  granularity: GranularityKind,
): string {
  const d = new Date(deadline);
  switch (granularity) {
    case '3h':
      return `${format(d, 'M/d', { locale: zhCN })} ${get3hSlotLabel(d.getHours())}`;
    case 'day':
      return format(d, 'M/d EEE', { locale: zhCN });
    case 'week':
      return format(startOfWeek(d, { weekStartsOn: WEEK_STARTS_ON }), 'M/d 起', { locale: zhCN });
  }
}
