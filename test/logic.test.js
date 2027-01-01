import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/logic.js';

test('按日本时间算日期', () => {
  assert.equal(L.jstToday(new Date('2026-12-31T15:00:00Z')), '2027-01-01');
  assert.equal(L.jstToday(new Date('2026-12-31T14:59:00Z')), '2026-12-31');
});
test('22 日起可约到下月底', () => {
  assert.equal(L.bookableUntil('2026-12-21'), '2026-12-31');
  assert.equal(L.bookableUntil('2026-12-22'), '2027-01-31');
  assert.deepEqual(L.weekStarts('2026-12-28'), ['2026-12-28', '2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']);
});
test('抽选日程（与网站显示一致：1/1～1/10 申请 2 月）', () => {
  const c = L.lotteryCycle('2026-12-28');
  assert.deepEqual([c.applyFrom, c.applyTo, c.target], ['2027-01-01', '2027-01-10', '2027-02']);
  assert.equal(L.lotteryCycle('2027-01-10').target, '2027-02');
  assert.equal(L.lotteryCycle('2027-01-11').target, '2027-03');
});
test('只匹配周末全天和平日 19 点', () => {
  const s = (date, hour, count = 1, court = 'A') => ({ court, date, hour, count });
  const yes = [s('2027-01-09', 7), s('2027-01-10', 19), s('2027-01-08', 19)];
  const no = [s('2027-01-08', 17), s('2027-01-09', 9, 0), s('2026-12-27', 9)];
  assert.deepEqual(L.matches([...yes, ...no], L.DEFAULT_CONFIG, '2026-12-28'), yes);
});
test('早中晚查询时刻按日本时间，跨日也对', () => {
  const at = (x) => Date.parse(x + '+09:00');
  const T = L.DEFAULT_CONFIG.times;
  assert.deepEqual(L.scanTimes(T, at('2026-12-28T13:00:00')), { due: at('2026-12-28T13:00:00'), next: at('2026-12-28T20:00:00') });
  assert.deepEqual(L.scanTimes(T, at('2026-12-28T02:00:00')), { due: at('2026-12-27T20:00:00'), next: at('2026-12-28T08:00:00') });
});
test('费用估算', () => {
  assert.equal(L.estimateFee({ court: 'A', date: '2027-01-08', hour: 19 }), 4000);
  assert.equal(L.estimateFee({ court: 'A', date: '2027-01-09', hour: 9 }), 3600);
  assert.equal(L.estimateFee({ court: 'A', date: '2027-01-09', hour: 15 }), 4100);
  assert.equal(L.estimateFee({ court: 'C', date: '2027-01-09', hour: 13 }), 5400);
});
test('校验：设置、预约数量、志愿数量', () => {
  assert.throws(() => L.checkConfig({ ...L.DEFAULT_CONFIG, times: ['25:00'] }), L.InputError);
  const a = (date, hour, court = 'A') => ({ court, date, hour });
  const t = '2026-12-28';
  assert.equal(L.checkBooking([a('2027-01-08', 9), a('2027-01-07', 9)], t)[0].date, '2027-01-07');
  for (const bad of [[], [a('2027-01-07', 8)], [a('2027-02-30', 9)], [a('2026-12-01', 9)], [a('2027-01-07', 9), a('2027-01-07', 9)],
    [a('2027-01-07', 9), a('2027-01-20', 9)], [a('2027-01-07', 9), a('2027-01-07', 9, 'C')], [a('2027-01-07', 9, '__proto__')]]) {
    assert.throws(() => L.checkBooking(bad, t), L.InputError);
  }
  const w = [a('2027-02-06', 9), a('2027-02-07', 11), a('2027-02-07', 9, 'C')];
  assert.equal(L.checkWishes(w, t).length, 3);
  assert.throws(() => L.checkWishes([...w, a('2027-02-13', 9)], t), /最多 2 件/);
  assert.throws(() => L.checkWishes([a('2027-01-30', 9)], t), L.InputError);
});
test('按间隔查询、盯场校验、旧设置兼容', () => {
  const T = (everyMin) => L.effectiveTimes({ everyMin, times: ['08:00'] });
  assert.deepEqual(T(0), ['08:00']); assert.deepEqual(T(180), ['07:00', '10:00', '13:00', '16:00', '19:00', '22:00']);
  assert.equal(T(30).at(-1), '23:30');
  assert.throws(() => L.checkConfig({ ...L.DEFAULT_CONFIG, everyMin: 5 }), L.InputError);
  const { everyMin, ...old } = L.DEFAULT_CONFIG;
  assert.equal(L.checkConfig({ ...old, times: ['08:30'] }).everyMin, 0);
  const w = { court: 'A', dates: ['2027-01-07'], hours: [19], lasts: 3 };
  assert.equal(L.checkWatch(w, '2026-12-28', 0).until, 3 * 3600e3);
  for (const bad of [{ dates: [] }, { dates: ['2027-01-07', '2027-01-12'] }, { dates: ['2027-02-01'] }, { hours: [] }, { lasts: 99 }, { court: 'C' }]) {
    assert.throws(() => L.checkWatch({ ...w, ...bad }, '2026-12-28', 0), L.InputError);
  }
});

test('抽选时段：按月份和施工排除不能选的', () => {
  assert.deepEqual(L.lotteryHours('2027-02'), { A: [7, 9, 11, 13, 15, 17, 19], C: [7, 9, 11, 13, 15] });
  assert.deepEqual(L.lotteryHours('2027-12').C, [7, 9, 11, 13]); assert.ok(L.lotteryHours('2027-03').B);
  const w = (court, date, hour) => () => L.checkWishes([{ court, date, hour }], '2027-01-01');
  assert.throws(w('B', '2027-02-06', 9), /施工/); assert.throws(w('C', '2027-02-06', 17), /没有 17/);
  assert.throws(() => L.checkWishes([{ court: 'A', date: '2027-02-06', hour: 9 }, { court: 'C', date: '2027-02-06', hour: 9 }], '2027-01-01'), /同一时间/);
  assert.equal(L.shownCycle('2027-01-15').target, '2027-02'); assert.equal(L.shownCycle('2027-01-22').target, '2027-03');
  assert.equal(L.shownCycle('2027-01-01').target, '2027-02');
});
