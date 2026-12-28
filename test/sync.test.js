import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SENDER, parseMail, applyMails } from '../src/sync.js';
import { createApp } from '../src/server.js';

// 和 Gmail 搜索结果里的摘要格式一致
const mail = (kind, date, { no = '2026000001', day = '2027/01/07(木)', time = '17:00-19:00', hall = '有明テニスＡ屋外ハードコート' } = {}) => ({
  sender: SENDER, date, subject: kind === 'booked' ? '予約申込みのお知らせ' : '予約取消のお知らせ',
  text: `${kind === 'booked' ? '下記の内容で、予約を受け付けました。' : '下記の予約を、取り消しました。'} ■予約番号 ：${no} ■利用日 ：${day} ■利用時間 ：${time} ■利用館 ：${hall} ■利用施設 ：ハード ■利用人数 ：2人 ■利用目的 ：テニス（ハード） ${kind === 'booked' ? '■利用料金 ：4000円' : '■設備予約有無 ：あり ****'}`,
});
const ev = (m) => parseMail(m).map((e) => ({ ...e, at: Date.parse(m.date) }));
const book = mail('booked', '2026-12-28T03:34:41Z'), cancel = mail('cancelled', '2026-12-28T03:35:09Z');

test('解析预约和取消邮件（摘要和正文都行）', () => {
  const want = [{ kind: 'booked', no: '2026000001', people: 2, fee: 4000, slots: [{ court: 'A', date: '2027-01-07', hour: 17 }] }];
  assert.deepEqual(parseMail(book), want);
  assert.deepEqual(parseMail({ ...book, text: book.text.replaceAll(' ■', '\n■').replace('4000', '4,000') }), want);
  assert.equal(parseMail(cancel)[0].kind, 'cancelled');
  assert.deepEqual(parseMail(mail('booked', 0, { time: '9:00-13:00' }))[0].slots.map((s) => s.hour), [9, 11]);
  assert.equal(parseMail({ ...book, subject: '利用者登録のお知らせ' }), null);
  assert.equal(parseMail({ ...book, sender: 'x@evil.example' }), null);
  assert.equal(parseMail(mail('booked', 0, { hall: '日比谷公園' })), null);
});
test('格式变了的邮件不采用', () => {
  assert.throws(() => parseMail(mail('booked', 0, { time: '17:30-19:30' })), /格式/);
  assert.throws(() => parseMail(mail('booked', 0, { day: '1月7日' })), /格式/);
  assert.throws(() => parseMail({ ...cancel, text: book.text }), /格式/);
  assert.throws(() => parseMail({ ...book, text: '下記の内容で、予約を受け付けました。 ■予約番号 ：1' }), /格式/);
});
test('按邮件更新：补编号、取消、同一时段重约都对', () => {
  const tool = [{ court: 'A', date: '2027-01-07', hour: 17, at: '2026-12-28T03:34:43.216Z' }];
  const once = applyMails(tool, [...ev(cancel), ...ev(book)]); // 顺序打乱也按时间算
  assert.equal(once.length, 1); assert.equal(once[0].no, '2026000001'); assert.ok(once[0].cancelledAt);
  assert.deepEqual(applyMails(once, [...ev(book), ...ev(cancel)]), once);
  // 之后又约到同一时段：旧邮件不能把新的标成取消
  const again = applyMails([...once, { ...tool[0], at: '2026-12-29T01:00:00.000Z' }], [...ev(book), ...ev(cancel)]);
  assert.equal(again.filter((b) => !b.cancelledAt).length, 1);
  const named = applyMails(again, [...ev(book), ...ev(cancel), ...ev(mail('booked', '2026-12-29T01:00:05Z', { no: '2026000002' }))]);
  assert.deepEqual(named.map((b) => [b.no, Boolean(b.cancelledAt)]), [['2026000001', true], ['2026000002', false]]);
});
test('从命令行走一遍：预约→加日程→取消→删日程', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ariake-'));
  const app = createApp({ file: path.join(dir, 's.json'), scanFn: async () => [], macFn: () => {}, mailFn: async () => {}, now: () => new Date('2026-12-28T04:00:00Z'), assistant: { state: {}, busy: false } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.server.close(); app.server.closeAllConnections(); fs.rmSync(dir, { recursive: true }); });
  const cli = (args, input) => new Promise((resolve) => {
    const p = execFile(process.execPath, [fileURLToPath(new URL('../scripts/sync.js', import.meta.url)), ...args], { env: { ...process.env, PORT: String(app.server.address().port) } }, (e, out, err) => resolve(e ? err : JSON.parse(out).calendarTodo));
    p.stdin.end(input ?? '');
  });
  const [add] = await cli(['mails'], JSON.stringify([book]));
  assert.equal(add.action, 'create'); assert.equal(add.startTime, '2027-01-07T17:00:00'); assert.equal(add.endTime, '2027-01-07T19:00:00');
  assert.deepEqual(await cli(['calendar', add.no, add.date, '17', '_ev_12345']), []);
  assert.deepEqual(await cli(['mails'], JSON.stringify([cancel, book])), [{ action: 'delete', no: '2026000001', date: '2027-01-07', hour: 17, eventId: '_ev_12345' }]);
  assert.deepEqual(await cli(['calendar', add.no, add.date, '17', 'deleted']), []);
  assert.equal(app.store.data.bookings[0].cal, 'removed');
  assert.match(await cli(['mails'], JSON.stringify([mail('booked', '2026-12-28T03:00:00Z', { time: 'x' })])), /格式/);
  assert.match(await cli(['calendar', '999', add.date, '17', '_ev_12345']), /没有这条预约/);
});
