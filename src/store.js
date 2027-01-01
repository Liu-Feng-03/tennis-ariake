import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_CONFIG, checkConfig } from './logic.js';

const EMPTY = { config: DEFAULT_CONFIG, slots: [], scannedAt: null, wishes: [], lotteryCounts: [], applied: [], appliedAt: null, wins: [], winsAt: null, lastReminder: null, people: null, bookings: [], watch: null, watchEnd: null, notify: { mac: true, mail: false, to: '' }, syncedAt: null };

export function openStore(file) {
  let data = structuredClone(EMPTY);
  if (fs.existsSync(file)) data = { ...data, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  // 旧版本的设置格式不同，换成新的默认值
  try { data.config = checkConfig(data.config); } catch { data.config = DEFAULT_CONFIG; }
  if (typeof data.notify?.mail !== 'boolean') data.notify = { ...EMPTY.notify, mac: data.notify?.mac ?? true };
  delete data.sync; // 旧版本的设置
  return {
    get data() { return data; },
    save(patch) {
      data = { ...data, ...patch };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(data));
      fs.renameSync(file + '.tmp', file);
    },
  };
}
