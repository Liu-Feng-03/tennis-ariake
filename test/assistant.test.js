// 用仿真页面测试（所有请求都被拦截，不会访问真实网站）
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssistant } from '../src/assistant.js';

const BASE = 'https://kouen.sports.metro.tokyo.lg.jp/web/';
const cell = (id, open) => `<td id="${id}" class="${open ? 'available' : ''}" onclick="pickCell(this)"><img alt="x"><div class="calendar-availability"><span>${open ? 3 : ''}</span></div>${open ? `<input type="hidden" id="S_${id}" value="0">` : ''}</td>`;

const block = (n, day, time = '9時00分～11時00分', park = '有明テニスＡ屋外ハードコート') => `<div>No.${n}${park} ${day}(木曜) 2027年</div><table><tr><th>利用時間</th><td>${time}</td></tr><tr><th>施設</th><td>ハード</td></tr><tr><th>利用面数</th><td>1面</td></tr><tr><th>種目 必須</th><td><select><option value="0">選択してください。</option><option value="5">テニス（ハード）</option></select></td></tr><tr><th>利用人数 必須</th><td><input type="tel" class="n"><button type="button">全予約に適用</button></td></tr></table>`;

function fake({ blocks = [block(1, '1月7日')], captcha = false, changed = null, ask = '予約申込処理を行います。よろしいですか?', penalty = false, lotteryOpen = true } = {}) {
  const st = { loggedIn: false, final: [], external: [] };
  const page = (title, body) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title></head><body><form name="form1">
    <label>利用者番号：</label><span>${st.loggedIn ? '12345678' : 'null'}</span>${st.loggedIn ? '' : '<button type="button" id="btn-login" onclick="location.href=\'login\'">ログイン</button>'}
    ${body}</form><script>var gLotWOpeLotSearchAction='lotlist',gLotWTransLotElectListAction='elect',gRsvWOpeHomeAction='index.jsp';
    function doAction(f,a){location.href=a}
    function pickCell(c){const s=document.getElementById('S_'+c.id);if(s)setTimeout(()=>s.value=1,100);c.dataset.on=1}</script></body></html>`;
  const handlers = {
    'index.jsp': () => page('ホーム', `<input type="date" id="daystart-home"><select id="purpose-home" onchange="setTimeout(()=>{document.querySelector('#bname-home').innerHTML='<option value=1350>有明A</option>'},100)"><option value="0">-</option><option value="1000_1020">hard</option></select><select id="bname-home"><option value="0">-</option></select><button type="button" id="btn-go" onclick="location.href='vacant'">検索</button>`),
    login: () => page('ログイン', '<input type="password">'),
    vacant: () => page('空き状況', `<table id="week-info"><tr><th>時間帯</th></tr><tr><th>９時</th>${cell('20270107_20', true)}${cell('20270108_20', true)}</tr><tr><th>１９時</th>${cell('20270107_70', false)}</tr></table>
      <button type="button" id="btn-go" onclick="${penalty ? "if(!confirm('penalty'))return;" : ''}location.href='confirm'">予約</button>`),
    confirm: () => page('予約内容確認', `<button type="button">予約</button><main><h2>予約内容確認</h2>${blocks.join('')}<button type="button" onclick="if(!confirm('${ask}'))return;fetch('final-book?'+[...document.querySelectorAll('.n,select')].map(e=>e.value)).then(()=>{location.href='${captcha ? 'robot' : 'done'}'})"> 予約</button><button type="button">キャンセル</button></main>`),
    robot: () => page('予約内容確認', `<main><h2>予約内容確認</h2>${(changed ?? blocks).join('')}<iframe src="recaptcha-frame"></iframe><textarea name="g-recaptcha-response" style="display:none"></textarea><button type="button" onclick="if(!confirm('${ask}'))return;fetch('final-again?'+[...document.querySelectorAll('.n,select')].map(e=>e.value)).then(()=>{location.href='done'})">予約</button></main><script>setTimeout(()=>alert('確認のため、チェックを入れてから、再度「予約」ボタンをクリックしてください。'),50)</script>`),
    'recaptcha-frame': () => '<p>robot</p>',
    done: () => page('予約完了', '<h2>予約完了</h2>'),
    lotlist: () => page('抽選一覧', `<table><tr><td>テニス（ハード）</td><td>${lotteryOpen ? '<button type="button" onclick="location.href=\'lotapply\'">申込</button>' : '受付前'}</td></tr><tr><td>テニス（人工芝）</td><td><button type="button" onclick="fetch('final-wrong')">申込</button></td></tr></table>`),
    lotapply: () => page('抽選申込み', `<select><option value="0">-</option><option value="1">有明テニスＢインドアコート</option><option value="2">有明テニスＡ屋外ハードコート</option></select>
      <table><tr><th>９時</th><td id="20270201_20" onclick="pickCell(this)">5/15</td></tr></table><a id="next-week" onclick="document.querySelector('td').id='20270206_20';document.querySelector('td').textContent='4/80'">次週</a>
      <button type="button" onclick="fetch('final-lottery')">申込み</button>`),
    elect: () => page('抽選結果', '<button type="button" onclick="fetch(\'final-elect\')">確認</button>'),
  };
  const prepare = (ctx) => ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (!u.startsWith(BASE)) { st.external.push(u); return r.abort(); }
    const name = u.slice(BASE.length);
    if (name.startsWith('final')) { st.final.push(name); return r.fulfill({ body: '' }); }
    return handlers[name] ? r.fulfill({ contentType: 'text/html; charset=utf-8', body: handlers[name]() }) : r.fulfill({ status: 404, body: '' });
  });
  return { st, prepare };
}

async function until(fn, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > end) throw new Error('超时'); await new Promise((r) => setTimeout(r, 50)); }
}
function make(t, opts) {
  const f = fake(opts); const counts = [], booked = [], need = [];
  const a = createAssistant({ headless: true, prepare: f.prepare, pollMs: 150, askAfterMs: 600, onBooked: (x) => booked.push(x), onNeedUser: (m) => need.push(m), onCounts: (c) => counts.push(...c) });
  t.after(() => a.close());
  const signIn = async () => { await until(() => a.state.phase === 'login'); f.st.loggedIn = true; await a.page.goto(BASE + 'index.jsp'); };
  return { a, counts, booked, need, signIn, ...f };
}
const slot = { court: 'A', date: '2027-01-07', hour: 9 };

test('预约：登录后核对两条预约都一致，填好人数并提交一次', async (t) => {
  const { a, st, booked, signIn } = make(t, { blocks: [block(1, '1月8日'), block(2, '1月7日')] });
  const slots = [slot, { ...slot, date: '2027-01-08' }];
  const done = a.book(slots, 4);
  await signIn(); await done;
  assert.equal(a.state.phase, 'done', a.state.message);
  assert.deepEqual(st.final, ['final-book?5,4,5,4']);
  assert.deepEqual(booked, [slots]); assert.deepEqual(st.external, []);
});
for (const [name, blocks] of Object.entries({
  日期不同: [block(1, '1月17日')], 时间不同: [block(1, '1月7日', '19時00分～21時00分')],
  场地不同: [block(1, '1月7日', undefined, '有明テニスＢインドアコート')], 多出一条: [block(1, '1月7日'), block(2, '1月8日')], 空白页: [],
})) {
  test(`预约：确认页${name}时不提交`, async (t) => {
    const { a, st, booked, signIn } = make(t, { blocks });
    const done = a.book([slot], 4);
    await signIn(); await done;
    assert.equal(a.state.phase, 'handover'); assert.match(a.state.message, /没有提交/);
    assert.deepEqual(st.final, []); assert.equal(booked.length, 0);
  });
}
const tick = (a) => a.page.evaluate(() => { document.querySelector('[name="g-recaptcha-response"]').value = 'by-user'; });
test('预约：机器人验证等用户勾选，勾完才再提交一次', async (t) => {
  const { a, st, booked, need, signIn } = make(t, { captcha: true });
  const done = a.book([slot], 4);
  await signIn(); await until(() => need.length === 1);
  assert.match(need[0], /ロボット/);
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(st.final.length, 1); assert.equal(booked.length, 0); // 没勾选就一直等
  await tick(a); await done;
  assert.equal(a.state.phase, 'done', a.state.message);
  assert.deepEqual(st.final, ['final-book?5,4', 'final-again?5,4']);
  assert.equal(booked.length, 1); assert.equal(need.length, 1);
});
test('预约：勾选后内容变了就不提交', async (t) => {
  const { a, st, booked, need, signIn } = make(t, { captcha: true, changed: [block(1, '1月8日')] });
  const done = a.book([slot], 4);
  await signIn(); await until(() => need.length === 1);
  await tick(a); await done;
  assert.equal(a.state.phase, 'handover'); assert.match(a.state.message, /没有提交/);
  assert.equal(st.final.length, 1); assert.equal(booked.length, 0);
});
test('预约：不认识的弹窗不替用户点', async (t) => {
  const { a, st, need, signIn } = make(t, { ask: '料金が変更されました。よろしいですか?' });
  const done = a.book([slot], 4);
  await signIn(); await until(() => need.length === 1);
  assert.match(need[0], /弹出了提示/);
  await new Promise((r) => setTimeout(r, 500));
  assert.deepEqual(st.final, []);
  await a.close(); await done;
});
test('预约：没空位就停下', async (t) => {
  const { a, st, signIn } = make(t);
  const done = a.book([{ ...slot, hour: 19 }], 4);
  await signIn(); await done;
  assert.equal(a.state.phase, 'handover'); assert.match(a.state.message, /没有空位/);
  assert.equal(await a.page.title(), '空き状況'); assert.deepEqual(st.final, []);
});
test('预约：罚分提示留给用户，不自动点', async (t) => {
  const { a, st, signIn } = make(t, { penalty: true });
  const done = a.book([slot], 4);
  await signIn();
  let dialog = null;
  await until(() => a.page);
  a.page.on('dialog', (d) => { dialog = d; });
  await until(() => dialog);
  await done;
  assert.equal(a.state.phase, 'handover');
  // 对话框仍开着：由“用户”点确定后才会继续
  await dialog.accept();
  await until(async () => (await a.page.title()) === '予約内容確認');
  assert.deepEqual(st.final, []);
});
test('抽选：选对种目、公园和日期，不点申込み，并记录申请数', async (t) => {
  const { a, st, counts, signIn } = make(t);
  const done = a.lottery({ court: 'A', date: '2027-02-06', hour: 9 });
  await signIn(); await done;
  assert.equal(a.state.phase, 'confirm', a.state.message);
  assert.equal(await a.page.locator('select').inputValue(), '2');
  assert.equal(await a.page.locator('td').getAttribute('data-on'), '1');
  assert.deepEqual(counts.at(-1), { court: 'A', date: '2027-02-06', hour: 9, courts: 4, applicants: 80 });
  assert.deepEqual(st.final, []);
});
test('抽选结果：只打开，不点确认', async (t) => {
  const { a, st, signIn } = make(t);
  const done = a.results();
  await signIn(); await done;
  await until(async () => (await a.page.title()) === '抽選結果');
  assert.deepEqual(st.final, []);
});
