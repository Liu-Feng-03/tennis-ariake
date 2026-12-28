import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { upload } from '../src/upload.js';
import { createApp } from '../src/server.js';

const git = (...a) => execFileSync('/usr/bin/git', a, { encoding: 'utf8' }).trim();
const state = { slots: [{ court: 'A', date: '2099-01-09', hour: 9, count: 2 }], scannedAt: '2026-12-28T08:00:00Z', config: { auto: true, everyMin: 60 }, bookings: [{ no: 'SECRET' }], notify: { to: 'SECRET' } };

test('没有 publish.json 就不上传；有时只发布网页和空位，且只留一个提交', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ariake-up-')); t.after(() => fs.rmSync(root, { recursive: true }));
  const remote = path.join(root, 'remote.git'); git('init', '-q', '--bare', remote);
  fs.mkdirSync(path.join(root, 'mobile')); fs.writeFileSync(path.join(root, 'mobile', 'index.html'), 'x');
  fs.mkdirSync(path.join(root, 'data')); fs.writeFileSync(path.join(root, 'data', 'state.json'), 'SECRET'); fs.writeFileSync(path.join(root, '.env'), 'SECRET');
  assert.equal(await upload(root, state, { remote }), false);
  assert.equal(git('-C', remote, 'branch'), '');
  const cfg = (o) => fs.writeFileSync(path.join(root, 'data', 'publish.json'), JSON.stringify({ repo: 'a/b', gh: '/usr/bin/true', name: 'n', email: 'n@users.noreply.github.com', ...o }));
  cfg({ email: 'me@example.com' }); await assert.rejects(upload(root, state, { remote }), /无效/);
  cfg(); assert.equal(await upload(root, state, { remote }), true); assert.equal(await upload(root, state, { remote }), true);
  assert.deepEqual(git('-C', remote, 'ls-tree', '-r', '--name-only', 'gh-pages').split('\n').sort(), ['.nojekyll', 'index.html', 'slots.json']);
  assert.equal(git('-C', remote, 'rev-list', '--count', 'gh-pages'), '1');
  assert.ok(!git('-C', remote, 'show', 'gh-pages:slots.json').includes('SECRET'));
});

test('每次查完就发布；失败不影响查询，连续失败只提醒一次', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ariake-up-')); t.after(() => fs.rmSync(dir, { recursive: true }));
  const notes = []; let n = 0, fail = false;
  const app = createApp({ file: path.join(dir, 's.json'), scanFn: async () => [], macFn: (x) => notes.push(x), assistant: { state: {} }, publishFn: async (s) => { n++; assert.ok(s.scannedAt); if (fail) throw new Error('x'); } });
  const scan = async () => { await app.runScan(); await new Promise((r) => setTimeout(r, 5)); };
  await scan(); assert.equal(n, 1); assert.equal(notes.length, 0);
  fail = true; await scan(); await scan(); assert.equal(n, 3); assert.equal(notes.length, 1);
  fail = false; await scan(); fail = true; await scan(); assert.equal(notes.length, 2);
});
