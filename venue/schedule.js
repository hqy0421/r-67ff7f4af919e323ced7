import { InvalidProject } from './model.js';

// 每周循环借用时段。星期编号与 JavaScript Date#getDay 一致：0=周日，6=周六。
// 时刻一律按运行环境的本地墙钟解释（网页 datetime-local 与场馆所在时区一致）。

export const WEEK_MINUTES = 7 * 24 * 60;
export const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
export const WEEKDAY_SHORT = ['日', '一', '二', '三', '四', '五', '六'];
const CLOCK_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/u;

export function clockToMinutes(value) {
  if (typeof value !== 'string' || !CLOCK_PATTERN.test(value)) {
    throw new InvalidProject('借用时段的时间需为 HH:MM（00:00–23:59）。');
  }
  const hour = Number(value.slice(0, 2));
  const minute = Number(value.slice(3, 5));
  return hour * 60 + minute;
}

export function minutesToClock(minutes) {
  const normalized = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hour = Math.floor(normalized / 60);
  const minute = normalized % 60;
  return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

export function formatDate(date) {
  return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
}

export function formatDateTime(date) {
  return formatDate(date) + ' ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes());
}

// 把外部传入的时刻（ISO 字符串、datetime-local 字符串或 Date）解析为周内相位。
// null / undefined / '' 表示“不按具体时刻”，调用方据此回退常设版。
export function parseMoment(moment) {
  if (moment === null || moment === undefined || moment === '') return null;
  const date = moment instanceof Date ? moment : new Date(moment);
  if (Number.isNaN(date.valueOf())) throw new InvalidProject('重演或出片时刻无效，请选择日期与时间。');
  const weekday = date.getDay();
  const minute = date.getHours() * 60 + date.getMinutes();
  return {
    date,
    weekday,
    minute,
    phase: weekday * 1440 + minute,
    text: formatDateTime(date) + ' ' + WEEKDAY_LABELS[weekday],
  };
}

// 归一化后的窗口：startPhase 落在 [0, WEEK)，endPhase 可能越过一周边界
// （例如周六 09:00 至周一 00:00 被展开到下一周的相位 11520）。
export function windowSpan(entry) {
  const startPhase = entry.startWeekday * 1440 + clockToMinutes(entry.startTime);
  let endPhase = entry.endWeekday * 1440 + clockToMinutes(entry.endTime);
  let wraps = false;
  if (endPhase <= startPhase) {
    endPhase += WEEK_MINUTES;
    wraps = true;
  }
  return { startPhase, endPhase, length: endPhase - startPhase, wraps };
}

// 半开区间 [start, end)：交还时刻的整点即恢复常设版。
export function phaseActive(span, phase) {
  const p = ((phase % WEEK_MINUTES) + WEEK_MINUTES) % WEEK_MINUTES;
  for (const shift of [-WEEK_MINUTES, 0, WEEK_MINUTES]) {
    const cursor = p + shift;
    if (cursor >= span.startPhase && cursor < span.endPhase) return true;
  }
  return false;
}

export function momentActive(entry, moment) {
  const timing = parseMoment(moment);
  return timing ? phaseActive(windowSpan(entry), timing.phase) : false;
}

// 扩展时间轴上的相位文本（可能超过 7 天，用于描述跨周重叠段）。
export function extendedPhaseText(phase) {
  const dayIndex = Math.floor(phase / 1440);
  const minute = ((phase % 1440) + 1440) % 1440;
  return '周' + WEEKDAY_SHORT[((dayIndex % 7) + 7) % 7] + ' ' + minutesToClock(minute);
}

export function arrangementWindowText(entry) {
  const endHint = entry.endWeekday === 1 && entry.endTime === '00:00'
    ? '（即周日深夜过零点）'
    : '';
  return '每周' + WEEKDAY_LABELS[entry.startWeekday] + ' ' + entry.startTime +
    ' 启用借用版 · 每周' + WEEKDAY_LABELS[entry.endWeekday] + ' ' + entry.endTime +
    ' 交还并恢复常设版' + endHint;
}

export function arrangementShortWindow(entry) {
  return '每周周' + WEEKDAY_SHORT[entry.startWeekday] + ' ' + entry.startTime +
    ' – 周' + WEEKDAY_SHORT[entry.endWeekday] + ' ' + entry.endTime;
}

function summary(entry) {
  return {
    id: entry.id,
    title: entry.title,
    signId: entry.signId,
    side: entry.side,
    windowText: arrangementWindowText(entry),
    shortWindow: arrangementShortWindow(entry),
  };
}

// 两个每周窗口在一周循环上的全部重叠段（原始扩展相位，已去重）。
export function overlapSegments(first, second) {
  const a = windowSpan(first);
  const b = windowSpan(second);
  const found = new Map();
  for (const shift of [-WEEK_MINUTES, 0, WEEK_MINUTES]) {
    const start = Math.max(a.startPhase, b.startPhase + shift);
    const end = Math.min(a.endPhase, b.endPhase + shift);
    if (start < end) found.set(start + '>' + end, { start, end });
  }
  return [...found.values()].map(segment => ({
    start: segment.start,
    end: segment.end,
    text: extendedPhaseText(segment.start) + ' – ' + extendedPhaseText(segment.end),
    minutes: segment.end - segment.start,
  })).sort((x, y) => x.start - y.start);
}

// 同一牌面（牌号 + A/B 面）上的两两时段重叠。重叠本身合法，但必须向操作员指出两份安排。
export function findOverlaps(borrows = []) {
  const groups = new Map();
  for (const entry of borrows) {
    const key = entry.signId + '/' + entry.side;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  const overlaps = [];
  for (const [key, list] of groups) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const segments = overlapSegments(list[i], list[j]);
        if (segments.length) {
          overlaps.push({
            key,
            signId: list[i].signId,
            side: list[i].side,
            first: summary(list[i]),
            second: summary(list[j]),
            segments,
            overlapText: segments.map(segment => segment.text).join('；'),
          });
        }
      }
    }
  }
  return overlaps;
}

export function activeArrangements(project, signId, side, moment) {
  const timing = parseMoment(moment);
  if (!timing) return [];
  return (project.borrows ?? []).filter(entry =>
    entry.signId === signId && entry.side === side &&
    phaseActive(windowSpan(entry), timing.phase));
}

// 裁决某牌面在指定时刻应看到的版本：
// 无时刻/无生效安排 → 常设版；恰好一份 → 借用版；多份 → 重叠冲突（由调用方并列两份）。
export function resolveFaceAt(project, signId, side, moment) {
  const sign = project.signs.find(item => item.id === signId);
  if (!sign) return { kind: 'missing' };
  const active = activeArrangements(project, signId, side, moment);
  if (active.length === 0) return { kind: 'permanent', face: sign.faces[side], arrangement: null };
  if (active.length === 1) return { kind: 'borrow', face: active[0].plate, arrangement: active[0] };
  return { kind: 'clash', face: null, arrangements: active };
}

export function editionSummary(resolved) {
  if (resolved.kind === 'borrow') {
    return {
      kind: 'borrow',
      arrangementId: resolved.arrangement.id,
      title: resolved.arrangement.title,
      windowText: arrangementWindowText(resolved.arrangement),
      shortWindow: arrangementShortWindow(resolved.arrangement),
    };
  }
  if (resolved.kind === 'clash') {
    return { kind: 'clash', arrangements: resolved.arrangements.map(summary) };
  }
  return { kind: 'permanent' };
}

// 以 around 为参照，求某安排当前正在发生或下一次的具体起止时刻（供装牌单打印）。
export function currentWindow(entry, around = new Date()) {
  const span = windowSpan(entry);
  const anchor = new Date(around.getFullYear(), around.getMonth(), around.getDate(), 0, 0, 0, 0);
  anchor.setDate(anchor.getDate() - ((anchor.getDay() + 6) % 7)); // 回到本周一
  const weekdayOffset = (entry.startWeekday + 6) % 7; // 周一为 0
  for (let week = -1; week <= 2; week++) {
    const start = new Date(anchor);
    start.setDate(start.getDate() + week * 7 + weekdayOffset);
    const [hour, minute] = entry.startTime.split(':').map(Number);
    start.setHours(hour, minute, 0, 0);
    const end = new Date(start.getTime() + span.length * 60_000);
    if (around >= start && around < end) return { active: true, start, end };
    if (start > around) return { active: false, start, end };
  }
  return null;
}

export function scheduleOverview(project, moment) {
  const timing = parseMoment(moment);
  const borrows = project.borrows ?? [];
  return {
    moment: timing ? timing.text : null,
    borrowCount: borrows.length,
    overlaps: findOverlaps(borrows),
    active: timing
      ? borrows
        .filter(entry => phaseActive(windowSpan(entry), timing.phase))
        .map(summary)
      : [],
  };
}
