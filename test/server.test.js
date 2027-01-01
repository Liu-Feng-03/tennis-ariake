import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../src/server.js';

async function setup(t, scanFn, start = '2026-12-28T03:00:00Z') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ariake-'));
  const clock = { t: Date.parse(start) };
  const notes = [], calls = [], mail = { sent: [], fail: false };
  const assistant = { state: { phase: 'idle' }, busy: false, book: (s) => calls.push(['book', s]), lottery: (w) => calls.push(['lottery', w]), confirmWin: (...x) => calls.push(['win', ...x]), applied() {}, results() {}, close() {} };
  const app = createApp({ file: path.join(dir, 's.json'), scanFn, macFn: (...a) => notes.push(a), mailFn: async (...a) => { if (mail.fail) throw new Error('x'); mail.sent.push(a); }, now: () => new Date(clock.t), assistant });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.server.close(); fs.rmSync(dir, { recursive: true }); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const post = async (url, body, origin = base) => {
    const r = await fetch(base + url, { method: 'POST', headers: origin ? { origin } : {}, body: JSON.stringify(body ?? {}) });
    return { code: r.status, body: await r.json() };
  };
  return { app, mail, clock, notes, calls, base, post };
}
const settle = () => new Promise((r) => setTimeout(r, 20));
const slot = { court: 'A', date: '2027-01-07', hour: 9, count: 3 };

test('每天早中晚各查一次，有符合的才提醒', async (t) => {
  let n = 0; let result = [slot];
  const { app, post, notes, clock } = await setup(t, async () => { n++; return result; }, '2026-12-27T23:00:10Z'); // 日本 08:00
  const run = async (iso) => { clock.t = Date.parse(iso); app.tick(); await settle(); };
  await run('2026-12-27T23:00:10Z'); assert.equal(n, 1); assert.equal(notes.length, 0); // 平日 9 点不提醒
  assert.equal((await post('/api/scan')).code, 400); // 手动查询冷却
  await run('2026-12-28T03:59:00Z'); assert.equal(n, 1);
  result = [slot, { ...slot, hour: 19 }];
  await run('2026-12-28T04:00:00Z'); assert.equal(n, 2); assert.equal(notes.length, 1); assert.match(notes[0][0], /1 个新/);
  await run('2026-12-28T11:00:00Z'); assert.equal(n, 3); assert.equal(notes.length, 2); assert.doesNotMatch(notes[1][0], /新/);
  await run('2026-12-28T20:00:00Z'); assert.equal(n, 3);
  await run('2026-12-29T01:30:00Z'); assert.equal(n, 4); // 睡眠错过 8:00，醒来补查
});
test('失败隔 30 分钟重试，每个时刻最多 3 次', async (t) => {
  let n = 0;
  const { app, clock, notes } = await setup(t, async () => { n++; throw new Error('x'); });
  app.tick(); await settle(); app.tick(); await settle(); assert.equal(n, 1);
  for (let i = 0; i < 6; i++) { clock.t += 30 * 60e3; if (i < 1) { app.tick(); await settle(); } }
  assert.equal(n, 2);
  clock.t = Date.parse('2026-12-28T11:00:00Z');
  for (let i = 0; i < 6; i++) { app.tick(); await settle(); clock.t += 30 * 60e3; }
  assert.equal(n, 5); assert.equal(notes.length, 1);
});
test('没有同意或没填人数就不能预约', async (t) => {
  const { post, calls } = await setup(t, async () => []);
  assert.equal((await post('/api/book', { slots: [slot], people: 4 })).code, 400);
  assert.equal((await post('/api/book', { slots: [slot], people: 4, approved: 'yes' })).code, 400);
  assert.equal((await post('/api/book', { slots: [slot], approved: true })).code, 400);
  assert.equal(calls.length, 0);
});
test('拒绝其他网站和伪造 Host 的请求', async (t) => {
  const { base, post, calls } = await setup(t, async () => []);
  assert.equal((await post('/api/book', { slots: [slot], people: 4, approved: true }, 'https://evil.example')).code, 403);
  assert.equal((await post('/api/book', { slots: [slot], people: 4, approved: true }, null)).code, 403);
  const code = await new Promise((r) => http.get(base + '/api/state', { headers: { host: 'evil.example' } }, (x) => { x.resume(); r(x.statusCode); }));
  assert.equal(code, 403);
  assert.equal(calls.length, 0);
  assert.equal((await post('/api/book', { slots: [slot], people: 4, approved: true })).code, 200);
  assert.equal(calls.length, 1);
});
test('抽选未开放时不能申请，开放后可以；每日提醒一次', async (t) => {
  const { app, post, clock, calls, notes } = await setup(t, async () => []);
  const wish = { court: 'A', date: '2027-02-06', hour: 9 };
  assert.equal((await post('/api/wishes', { wishes: [wish] })).code, 200);
  assert.equal((await post('/api/lottery', { wish })).code, 400);
  clock.t = Date.parse('2026-12-31T15:00:30Z');
  app.tick(); app.tick(); await settle();
  assert.equal(notes.filter((x) => x[1].includes('2 月的抽选今天开始')).length, 1);
  assert.equal((await post('/api/lottery', { wish })).code, 200);
  assert.deepEqual(calls, [['lottery', wish]]);
});
test('盯场：每 5 分钟只查一周，新空位才提醒，到时自动结束', async (t) => {
  const args = []; let free = 0;
  const { app, base, post, clock, notes } = await setup(t, async (...a) => { args.push(a); return [{ ...slot, hour: 19, count: free }, { ...slot, hour: 9, count: 5 }]; });
  app.store.save({ config: { ...app.store.data.config, auto: false } }); // 只测盯场
  const w = { court: 'A', dates: ['2027-01-07', '2027-01-08'], hours: [19], lasts: 1 };
  const step = async (min) => { clock.t += min * 60e3; app.tick(); await settle(); };
  assert.equal((await post('/api/watch', w)).code, 200); await settle();
  assert.deepEqual(args, [[['A'], { weeks: ['2027-01-07'] }]]);
  await step(4); assert.equal(args.length, 1);
  await post('/api/watch/stop'); await post('/api/watch', w); await settle(); assert.equal(args.length, 1); // 重开也不能更频繁
  await step(1); assert.equal(args.length, 2); assert.equal(notes.length, 0);
  free = 2; await step(5); assert.equal(notes.length, 1); assert.match(notes[0][1], /1\/7（四）19:00 剩2面/);
  await step(5); assert.equal(notes.length, 1);
  free = 0; await step(5); free = 1; await step(5); assert.equal(notes.length, 2);
  const view = async () => (await fetch(base + '/api/state')).json();
  const v = await view(); assert.equal(v.watch.found.length, 1); assert.equal(v.watch.next - v.watch.last, 5 * 60e3); assert.equal(v.watch.busy, false);
  await step(60); assert.match(notes.at(-1)[0], /结束/); assert.equal(app.store.data.watch, null); assert.match((await view()).watchEnd.reason, /自动结束/);
  await post('/api/watch', w); assert.match((await post('/api/watch/stop')).body.watchEnd.reason, /取消/);
});
test('盯场：连续失败会放慢并停止', async (t) => {
  let n = 0;
  const { app, post, clock, notes } = await setup(t, async () => { n++; throw new Error('x'); });
  app.store.save({ config: { ...app.store.data.config, auto: false } }); // 只测盯场
  await post('/api/watch', { court: 'A', dates: ['2027-01-07'], hours: [19], lasts: 6 }); await settle();
  for (const [min, want] of [[5, 1], [5, 2], [10, 2], [10, 3], [60, 3]]) { clock.t += min * 60e3; app.tick(); await settle(); assert.equal(n, want); }
  assert.ok(notes.some((x) => x[0].includes('盯场已停止')));
});
test('邮件：默认关闭；打开后才发给填写的地址；失败时退回 Mac', async (t) => {
  const { app, post, mail, notes, clock } = await setup(t, async () => [{ ...slot, hour: 19 }], '2026-12-27T23:00:10Z');
  app.tick(); await settle(); assert.equal(mail.sent.length, 0); assert.equal(notes.length, 1);
  assert.equal((await post('/api/notify/test')).code, 400);
  for (const to of ['', 'abc', 'a@b.com, c@d.com', 'a@b.com\nx']) assert.equal((await post('/api/notify', { mac: false, mail: true, to })).code, 400);
  assert.equal((await post('/api/notify', { mac: false, mail: true, to: ' me@example.com ' })).code, 200);
  assert.equal((await post('/api/notify/test')).code, 200); assert.equal(mail.sent.length, 1);
  clock.t = Date.parse('2026-12-28T04:00:00Z'); app.tick(); await settle();
  assert.equal(mail.sent.length, 2); assert.equal(mail.sent[1][0], 'me@example.com'); assert.match(mail.sent[1][2], /1\/7（四）19:00/); assert.equal(notes.length, 1);
  mail.fail = true; clock.t = Date.parse('2026-12-28T11:00:00Z'); app.tick(); await settle(); assert.equal(notes.length, 2);
});

test('中签：只在 14～20 日、只能选官网上读到的', async (t) => {
  const { app, post, calls, clock } = await setup(t, async () => []);
  const win = { court: 'A', date: '2027-02-06', hour: 9 };
  app.store.save({ wins: [win], applied: [{ ...win, category: 'テニス（ハード）' }] });
  const send = (b) => post('/api/win', { slot: win, people: 4, ...b });
  clock.t = Date.parse('2027-01-05T03:00:00Z');
  assert.equal((await send()).code, 400); assert.equal((await post('/api/results')).code, 400);
  assert.match((await post('/api/lottery', { wish: win })).body.error, /已经申请过/);
  clock.t = Date.parse('2027-01-15T03:00:00Z');
  assert.equal((await send({ slot: { ...win, hour: 11 } })).code, 400);
  assert.equal((await send({ people: null })).code, 400); assert.equal(calls.length, 0);
  const ok = await send(); assert.equal(ok.code, 200); assert.deepEqual(calls, [['win', win, 4]]);
  assert.equal(ok.body.shown.target, '2027-02'); assert.equal(ok.body.wins.length, 1);
});
