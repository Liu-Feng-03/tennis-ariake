import test from 'node:test';
import assert from 'node:assert/strict';
import { publicData } from '../src/publish.js';

test('手机数据只有空位，不带任何个人内容', () => {
  const s = (o) => ({ court: 'A', date: '2027-01-09', hour: 9, count: 2, status: 'x', ...o });
  const state = {
    scannedAt: '2026-12-28T08:00:00Z', slots: [s({ hour: 11 }), s(), s({ hour: 13, count: 0 }), s({ date: '2026-12-27' })],
    bookings: [{ no: 'SECRET1', court: 'A' }], notify: { to: 'SECRET2@example.com' }, config: { courts: ['A'], x: 'SECRET3' }, wishes: ['SECRET4'], people: 4, watch: { x: 'SECRET5' },
  };
  const d = publicData(state, new Date('2026-12-28T08:10:00Z'));
  assert.deepEqual(Object.keys(d).sort(), ['courts', 'free', 'until', 'updatedAt']);
  assert.deepEqual(d.free, [{ court: 'A', date: '2027-01-09', hour: 9, count: 2, fee: 3600 }, { court: 'A', date: '2027-01-09', hour: 11, count: 2, fee: 3600 }]);
  assert.deepEqual(d.courts.map((c) => c.id), ['A']);
  assert.equal(d.until, '2027-01-31');
  assert.ok(!JSON.stringify(d).includes('SECRET'));
});
