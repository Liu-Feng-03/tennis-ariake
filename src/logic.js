// 纯逻辑：日期（日本时间）、抽选日程、提醒筛选、输入校验。不访问网络。

export const COURTS = {
  A: { id: 'A', name: 'A 室外硬地', park: '1350', purpose: '1000_1020', category: 'テニス（ハード）', hours: [7, 9, 11, 13, 15, 17, 19] },
  B: { id: 'B', name: 'B 室内硬地', park: '1370', purpose: '1000_1020', category: 'テニス（ハード）', hours: [7, 9, 11, 13, 15, 17, 19] },
  C: { id: 'C', name: 'C 人工草', park: '1360', purpose: '1000_1030', category: 'テニス（人工芝）', hours: [7, 9, 11, 13, 15, 17] },
};
export const ALL_HOURS = [7, 9, 11, 13, 15, 17, 19];
export const DEFAULT_CONFIG = {
  auto: true, everyMin: 0, times: ['08:00', '13:00', '20:00'], courts: ['A', 'B', 'C'],
  weekdayHours: [19], weekendHours: ALL_HOURS,
};

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => d.toISOString().slice(0, 10);

/** 日本时间的今天 YYYY-MM-DD */
export const jstToday = (now = new Date()) => iso(new Date(now.getTime() + 9 * 3600e3));

export function addDays(date, n) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}

/** 某日所在月份偏移 n 个月后的 YYYY-MM */
export function addMonths(date, n) {
  const [y, m] = date.split('-').map(Number);
  return iso(new Date(Date.UTC(y, m - 1 + n, 1))).slice(0, 7);
}

export function monthEnd(ym) {
  const [y, m] = ym.split('-').map(Number);
  return iso(new Date(Date.UTC(y, m, 0)));
}

export const weekday = (date) => new Date(date + 'T00:00:00Z').getUTCDay();

export function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && iso(d) === s;
}

/** 先到先得能约到哪天：22 日起放出下个月 */
export function bookableUntil(today) {
  return monthEnd(addMonths(today, Number(today.slice(8)) >= 22 ? 1 : 0));
}

/** 需要查询的每一周的起始日 */
export function weekStarts(today) {
  const end = bookableUntil(today);
  const out = [];
  for (let d = today; d <= end; d = addDays(d, 7)) out.push(d);
  return out;
}

/** 当前（或下一轮）抽选的日程 */
export function lotteryCycle(today) {
  const applyMonth = addMonths(today, Number(today.slice(8)) <= 10 ? 0 : 1);
  return {
    target: addMonths(applyMonth + '-01', 1),
    applyFrom: `${applyMonth}-01`, applyTo: `${applyMonth}-10`,
    confirmFrom: `${applyMonth}-14`, confirmTo: `${applyMonth}-20`,
    openFrom: `${applyMonth}-22`,
  };
}

/** 页面上显示哪一轮：结果和确认期（到 21 日）还是本月这一轮，之后才换下一轮 */
export function shownCycle(today) {
  return lotteryCycle(Number(today.slice(8)) <= 21 ? today.slice(0, 8) + '01' : today);
}

/** 预定施工，不能用的期间 */
const CLOSED = { B: ['2027-01-12', '2027-03-26'] };
const isClosed = (court, date) => Boolean(CLOSED[court]) && date >= CLOSED[court][0] && date <= CLOSED[court][1];

/** 某个月抽选能选的场地和时段（官方利用案内）。整月施工的场地不列出 */
export function lotteryHours(month) {
  const m = Number(month.slice(5));
  const last = addDays(addMonths(month + '-01', 1) + '-01', -1);
  const turf = m >= 11 || m === 1 ? [7, 9, 11, 13] : [7, 9, 11, 13, 15];
  return Object.fromEntries(Object.keys(COURTS)
    .filter((c) => !(isClosed(c, month + '-01') && isClosed(c, last)))
    .map((c) => [c, c === 'C' ? turf : COURTS[c].hours]));
}

/** 当天该发的日程提醒 */
export function scheduleReminder(today) {
  const target = Number(addMonths(today, 1).slice(5));
  return {
    1: `${target} 月的抽选今天开始申请，10 日截止`,
    9: `${target} 月的抽选明天 23:59 截止`,
    10: `${target} 月的抽选今天 23:59 截止`,
    14: '抽选结果出来了，20 日前必须确认，否则作废',
    19: '中签确认明天 23:59 截止',
    20: '中签确认今天 23:59 截止，不确认就作废',
    22: `${target} 月的空位今天开始先到先得`,
  }[Number(today.slice(8))] ?? null;
}

export const slotKey = (s) => `${s.court}|${s.date}|${s.hour}`;

/** 有空位、还没过期、且符合星期和时段条件 */
export function matches(slots, config, today) {
  return slots.filter((s) => s.count > 0 && s.date >= today && config.courts.includes(s.court)
    && ([0, 6].includes(weekday(s.date)) ? config.weekendHours : config.weekdayHours).includes(s.hour));
}

export const EVERY = [0, 30, 60, 180]; // 0 = 按选定的时间点
export const WATCH_MIN = 5;
export const WATCH_HOURS = [1, 3, 6, 12];

/** 按间隔查询时换算成 7:00～23:30 之间的时间点 */
export function effectiveTimes({ everyMin, times }) {
  if (!everyMin) return times;
  const out = [];
  for (let m = 7 * 60; m < 24 * 60; m += everyMin) out.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  return out;
}

export const monday = (date) => addDays(date, -((weekday(date) + 6) % 7));

/** 盯场：一种场地、同一周内的几天、若干时段，限时 */
export function checkWatch(w, today, nowMs) {
  const court = Object.hasOwn(COURTS, w?.court) ? COURTS[w.court] : null;
  if (!court) throw new InputError('场地无效');
  const dates = Array.isArray(w.dates) ? [...new Set(w.dates)].sort() : [];
  if (!dates.length || !dates.every(isDate)) throw new InputError('至少选一天');
  if (dates[0] < today || dates.at(-1) > bookableUntil(today)) throw new InputError('日期还没开放预约，或已经过去');
  if (monday(dates[0]) !== monday(dates.at(-1))) throw new InputError('一次只能盯同一周');
  const hours = subset(w.hours, court.hours, '时段');
  if (!hours.length) throw new InputError('至少选一个时段');
  if (!WATCH_HOURS.includes(w.lasts)) throw new InputError('持续时间无效');
  return { court: court.id, dates, hours, until: nowMs + w.lasts * 3600e3 };
}

/** 最近一个已到的查询时刻、下一个查询时刻（毫秒，日本时间） */
export function scanTimes(times, nowMs) {
  const today = jstToday(new Date(nowMs));
  const all = [-1, 0, 1].flatMap((n) => times.map((t) => Date.parse(`${addDays(today, n)}T${t}:00+09:00`))).sort((a, b) => a - b);
  return { due: all.filter((t) => t <= nowMs).at(-1), next: all.find((t) => t > nowMs) };
}

/** 估算费用（日元，一般）。祝日按平日算会偏低，以网站为准 */
export function estimateFee({ court, date, hour }) {
  const month = Number(date.slice(5, 7));
  const winter = month >= 11 || month === 1;
  const hours = court === 'C' && ((winter && hour === 13) || (month >= 4 && month <= 8 && hour === 15)) ? 3 : 2;
  const weekend = [0, 6].includes(weekday(date));
  const rate = court === 'B' ? (weekend ? 5400 : 4500) : (weekend ? 1800 : 1500);
  const lightFrom = month >= 4 && month <= 8 ? 18 : winter ? 16 : 17;
  const lit = court === 'A' ? Math.max(0, hour + hours - Math.max(hour, lightFrom)) : 0;
  return rate * hours + 500 * lit;
}

export class InputError extends Error {}

const subset = (value, allowed, label) => {
  if (!Array.isArray(value) || value.some((v) => !allowed.includes(v))) throw new InputError(`${label}无效`);
  return allowed.filter((v) => value.includes(v));
};

export function checkConfig(c) {
  const times = Array.isArray(c?.times) ? [...new Set(c.times)].sort() : [];
  if (times.length < 1 || times.length > 24 || times.some((t) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))) throw new InputError('至少选一个查询时间');
  const everyMin = c.everyMin ?? 0;
  if (!EVERY.includes(everyMin)) throw new InputError('查询频率无效');
  const courts = subset(c.courts, Object.keys(COURTS), '场地');
  if (!courts.length) throw new InputError('至少选一种场地');
  return {
    auto: c.auto === true, everyMin, times, courts,
    weekdayHours: subset(c.weekdayHours, ALL_HOURS, '平日时段'),
    weekendHours: subset(c.weekendHours, ALL_HOURS, '周末时段'),
  };
}

export function checkPeople(n) {
  if (!Number.isInteger(n) || n < 1 || n > 30) throw new InputError('请填写利用人数（1～30）');
  return n;
}

function checkSlot(s) {
  const court = Object.hasOwn(COURTS, s?.court) ? COURTS[s.court] : null;
  if (!court || !isDate(s.date) || !court.hours.includes(s.hour)) throw new InputError('时段无效');
  return { court: s.court, date: s.date, hour: s.hour };
}

/** 一次预约最多 2 个：同一场地、时段不重复、在同一屏的 7 天内 */
export function checkBooking(slots, today) {
  if (!Array.isArray(slots) || slots.length < 1 || slots.length > 2) throw new InputError('一次选 1～2 个时段');
  const out = slots.map(checkSlot).sort((a, b) => (a.date + pad(a.hour)).localeCompare(b.date + pad(b.hour)));
  if (out[0].date < today) throw new InputError('日期已经过去');
  if (out.length === 2) {
    if (out[0].court !== out[1].court) throw new InputError('两个时段要在同一种场地');
    if (out[0].date === out[1].date && out[0].hour === out[1].hour) throw new InputError('两个时段不能相同');
    if (out[1].date > addDays(out[0].date, 6)) throw new InputError('两个时段要在 7 天以内');
  }
  return out;
}

/** 抽选志愿：每个种目最多 2 件，日期须在抽选对象月 */
export function checkWishes(wishes, today) {
  if (!Array.isArray(wishes)) throw new InputError('志愿无效');
  const { target } = lotteryCycle(today);
  const hours = lotteryHours(target);
  const seen = new Set();
  const times = new Set();
  const perCategory = {};
  return wishes.map((w) => {
    const s = checkSlot(w);
    if (!s.date.startsWith(target)) throw new InputError(`这一轮抽选只能选 ${target} 的日期`);
    if (isClosed(s.court, s.date)) throw new InputError(`${COURTS[s.court].name}这天预定施工，不能申请`);
    if (!hours[s.court]?.includes(s.hour)) throw new InputError(`${COURTS[s.court].name}这个月没有 ${s.hour}:00 的时段`);
    if (seen.has(slotKey(s))) throw new InputError('志愿重复了');
    seen.add(slotKey(s));
    if (times.has(s.date + s.hour)) throw new InputError('同一时间不能约两个场，请换一个时间');
    times.add(s.date + s.hour);
    const cat = COURTS[s.court].category;
    perCategory[cat] = (perCategory[cat] ?? 0) + 1;
    if (perCategory[cat] > 2) throw new InputError(`${cat} 最多 2 件`);
    return s;
  });
}

/** 申请前对照已申请的内容（官网上读到的），有问题就说明原因 */
export function lotteryProblem(wish, applied) {
  if (applied.some((a) => slotKey(a) === slotKey(wish))) return '这个时段已经申请过了';
  if (applied.some((a) => a.date === wish.date && a.hour === wish.hour)) return '同一时间已经申请了别的场地';
  const { category } = COURTS[wish.court];
  if (applied.filter((a) => a.category === category).length >= 2) return `${category} 已经申请了 2 件。要换的话，请先在官网取消一件`;
  return null;
}
