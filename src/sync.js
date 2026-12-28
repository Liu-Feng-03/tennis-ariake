// 根据官网的确认邮件更新预约状态。纯逻辑，不读邮箱、不访问网络。
import { COURTS, InputError, isDate, slotKey } from './logic.js';

export const SENDER = 'reserve@sports.metro.tokyo.lg.jp';

const bad = () => new InputError('确认邮件的格式和以前不一样，没有采用');

/**
 * 解析一封邮件 → [{ kind:'booked'|'cancelled', no, people, fee, slots }]。text 可以是正文，也可以是 Gmail 搜索结果里的摘要。
 * 不是预约/取消邮件，或不是有明的场地：null。是但看不懂：抛错，不猜。
 */
export function parseMail({ sender, subject = '', text = '' }) {
  const kind = { 予約申込みのお知らせ: 'booked', 予約取消のお知らせ: 'cancelled' }[subject.trim()];
  if (!kind || sender !== SENDER) return null;
  const body = text.normalize('NFKC');
  if (!body.includes(kind === 'booked' ? '予約を受け付けました' : '取り消しました')) throw bad();
  const all = (name) => [...body.matchAll(new RegExp(`■${name}\\s*:\\s*([^■*\\n]+)`, 'g'))].map((m) => m[1].trim());
  const nos = all('予約番号'), dates = all('利用日'), times = all('利用時間'), halls = all('利用館');
  if (!halls.length || new Set([nos.length, dates.length, times.length, halls.length]).size !== 1) throw bad();
  const people = all('利用人数'), fees = all('利用料金');
  const out = [];
  halls.forEach((hall, i) => {
    const court = /^有明テニス([ABC])/.exec(hall)?.[1];
    if (!court) return; // 其他公园
    const d = /^(\d{4})\/(\d{2})\/(\d{2})/.exec(dates[i]), t = /^(\d{1,2}):00-(\d{1,2}):00$/.exec(times[i]);
    const date = d && d.slice(1).join('-'), from = Number(t?.[1]), to = Number(t?.[2]);
    const slots = [];
    for (let h = from; h < to; h += 2) slots.push({ court, date, hour: h });
    if (!/^\d+$/.test(nos[i]) || !isDate(date) || !slots.length || (to - from) % 2 || slots.some((s) => !COURTS[court].hours.includes(s.hour))) throw bad();
    const fee = Number(fees[i]?.replace(/[^\d]/g, '')) || null;
    out.push({ kind, no: nos[i], people: parseInt(people[i], 10) || null, fee, slots });
  });
  return out.length ? out : null;
}

/** 按时间顺序套用邮件，返回新的预约列表；重复套用结果不变 */
export function applyMails(bookings, events) {
  const list = bookings.map((b) => ({ ...b }));
  for (const e of [...events].sort((a, b) => a.at - b.at)) {
    for (const s of e.slots) {
      const at = new Date(e.at).toISOString();
      const mine = list.find((b) => b.no === e.no && slotKey(b) === slotKey(s))
        // 工具刚约到、还没有编号的那条；只认发生在这封邮件前后的，避免和以后重约的同一时段混淆
        ?? list.find((b) => !b.no && !b.cancelledAt && slotKey(b) === slotKey(s) && (e.kind === 'cancelled' || Math.abs(Date.parse(b.at) - e.at) < 30 * 60e3));
      if (e.kind === 'booked') {
        const info = { no: e.no, people: e.people, fee: e.fee };
        if (mine) Object.assign(mine, info); else list.push({ ...s, at, ...info });
      } else if (mine) {
        mine.no = e.no; mine.cancelledAt ??= at;
      }
    }
  }
  return list;
}

/** 日历还差什么：约到的要加，取消的要按日程编号删。过去的不管 */
export const calendarTodo = (bookings, today) => bookings
  .filter((b) => b.no && b.date >= today && (b.cancelledAt ? b.eventId : !b.eventId))
  .map((b) => (b.cancelledAt ? { action: 'delete', no: b.no, date: b.date, hour: b.hour, eventId: b.eventId } : {
    action: 'create', no: b.no, date: b.date, hour: b.hour,
    startTime: `${b.date}T${String(b.hour).padStart(2, '0')}:00:00`, endTime: `${b.date}T${String(b.hour + 2).padStart(2, '0')}:00:00`,
    summary: `网球 ${COURTS[b.court].name}`, location: '有明テニスの森公園',
    description: [`予約番号 ${b.no}`, b.people && `人数：${b.people} 人`, b.fee && `费用：${b.fee.toLocaleString()} 日元`, '取消请到官方网站：https://kouen.sports.metro.tokyo.lg.jp/web/index.jsp'].filter(Boolean).join('\n'),
  }));
