// 手机网页用的公开数据：只挑出空位，绝不带预约、设置、邮箱等个人内容。
import { COURTS, bookableUntil, estimateFee, jstToday } from './logic.js';

// 官网上的场地名，方便在手机上对照着选
const OFFICIAL = { A: '有明テニスＡ屋外ハードコート', B: '有明テニスＢインドアコート', C: '有明テニスＣ人工芝コート' };

export function publicData({ slots, scannedAt }, now = new Date()) {
  const today = jstToday(now);
  const seen = new Set(slots.map((s) => s.court));
  return {
    updatedAt: scannedAt, until: bookableUntil(today),
    courts: Object.values(COURTS).filter((c) => seen.has(c.id)).map(({ id, name, category }) => ({ id, name, category, official: OFFICIAL[id] })),
    free: slots.filter((s) => s.count > 0 && s.date >= today)
      .map(({ court, date, hour, count }) => ({ court, date, hour, count, fee: estimateFee({ court, date, hour }) }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.hour - b.hour || a.court.localeCompare(b.court)),
  };
}
