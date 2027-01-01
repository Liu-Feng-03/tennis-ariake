// 用仿真页面测试（所有请求都被拦截，不会访问真实网站）
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssistant } from '../src/assistant.js';

const entry = (no, day, time, place, cat, label) => `<div>申込番号：${no}<br>状態：受付中<br>分類：${cat}<br>公園・施設：${place} ${cat}<br>利用日：${day}(土曜) 2027年<br>時刻：${time}<button type="button" onclick="this.dataset.on=1">${label}</button></div>`;
const A = '有明テニスＡ屋外ハードコート', HARD = 'テニス（ハード）';

const BASE = 'https://kouen.sports.metro.tokyo.lg.jp/web/';
const cell = (id, open) => `<td id="${id}" class="${open ? 'available' : ''}" onclick="pickCell(this)"><img alt="x"><div class="calendar-availability"><span>${open ? 3 : ''}</span></div>${open ? `<input type="hidden" id="S_${id}" value="0">` : ''}</td>`;

const block = (n, day, time = '9時00分～11時00分', park = '有明テニスＡ屋外ハードコート') => `<div>No.${n}${park} ${day}(木曜) 2027年</div><table><tr><th>利用時間</th><td>${time}</td></tr><tr><th>施設</th><td>ハード</td></tr><tr><th>利用面数</th><td>1面</td></tr><tr><th>種目 必須</th><td><select><option value="0">選択してください。</option><option value="5">テニス（ハード）</option></select></td></tr><tr><th>利用人数 必須</th><td><input type="tel" class="n"><button type="button">全予約に適用</button></td></tr></table>`;

function fake({ blocks = [block(1, '1月7日')], captcha = false, changed = null, ask = '予約申込処理を行います。よろしいですか?', penalty = false, lotteryOpen = true, applied = [], wrongDay = null, wins = null } = {}) {
  const st = { list: [...applied], loggedIn: false, final: [], external: [] };
  const page = (title, body) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title></head><body><form name="form1">
    <label>利用者番号：</label><span>${st.loggedIn ? '12345678' : 'null'}</span>${st.loggedIn ? '' : '<button type="button" id="btn-login" onclick="location.href=\'login\'">ログイン</button>'}
    ${body}</form><script>var gLotWOpeLotSearchAction='lotlist',gLotWTransLotElectListAction='elect',gLotWTransLotCancelListAction='lotcheck',gRsvWOpeHomeAction='index.jsp';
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
    lotcheck: () => page('抽選申込みの確認', `<main><h2>抽選申込みの確認</h2>${st.list.join('')}<button type="button">もどる</button></main>`),
    lotlist: () => page('抽選一覧', `<main><table><tr><td>テニス（ハード）</td><td>2027年1月1日～2027年1月10日</td><td>2027年2月</td><td>${lotteryOpen ? '<button type="button" onclick="location.href=\'lotapply\'">申込み</button>' : '受付前'}</td></tr><tr><td>テニス（人工芝）</td><td>2027年2月</td><td><button type="button" onclick="fetch('final-wrong')">申込み</button></td></tr></table></main>`),
    // 与真实页面相同：「施設」先留着上一个公园的选项，选了施設才出日历；日期在表头，格子没有编号
    lotapply: () => page('利用時間設定', `<main><h2>抽選申込み</h2><select id="bname" onchange="setTimeout(()=>{document.querySelector('#iname').innerHTML='<option value=>選択してください。</option><option value=7>テニス（ハード）</option>'},50)"><option value="1">大井ふ頭中央海浜公園Ａ</option><option value="2">有明テニスＡ屋外ハードコート</option><option value="3">有明テニスＢインドアコート</option></select>
      <select id="iname" onchange="if(this.value==='7')show('20270201','20270202','13','0')"><option value="">選択してください。</option><option value="5">テニス（ハード）</option></select>
      <table id="usedate-table"><thead></thead><tbody></tbody></table><button type="button" id="next-week" onclick="show('20270205','20270206','4','80')">翌週</button><p id="chosen"></p>
      <button type="submit" id="btn-go" onclick="event.preventDefault();if(document.querySelector('#chosen').textContent==='20270206 900')location.href='lotconfirm'"><i> </i>申込み</button></main>
      <script>function show(a,b,n,m){const c=(d,h)=>'<td onclick="document.querySelector(\\'#chosen\\').textContent=\\''+d+' '+h+'\\'">'+n+'<span> / <br></span><span>'+m+'</span></td>';
        document.querySelector('thead').innerHTML='<tr><th>時間帯</th>'+[a,b].map(d=>'<th>2月<input type="checkbox" style="display:none" name="selectUseYMD" value="'+d+'"></th>').join('')+'</tr>';
        document.querySelector('tbody').innerHTML=[['７：００',700],['９：００',900]].map(([t,h])=>'<tr><th>'+t+'</th>'+c(a,h)+c(b,h)+'</tr>').join('')}</script>`),
    lotconfirm: () => page('抽選申込み確認', `<main><h2>抽選申込み確認</h2><style>.sp{display:none}</style><table><tr><th>分類</th><th>利用日</th><th>時間</th><th>利用面数</th></tr><tr><td><span class="sp">分類：</span>テニス（ハード）</td><td><span class="sp">公園：</span>${A}</td><td><span class="sp">利用日：</span><span>${wrongDay ?? '2月6日'}(土曜)</span><span>祝日</span>&nbsp;2027年</td><td><span class="sp">利用時間：</span>09時00分～11時00分</td><td><span class="sp">利用面数：</span>1面</td></tr></table>
      <select id="no"><option value="0">選択してください。</option><option value="1">申込み1件目</option><option value="2">申込み2件目</option></select>
      <button type="button" onclick="if(!confirm('抽選申込処理を行います。よろしいですか？'))return;fetch('final-lottery?'+document.querySelector('#no').value).then(()=>{location.href='lotdone'})"> 申込み</button><button type="button">もどる</button></main>`),
    lotdone: () => { st.list.push(entry(2, '2月6日', '09時00分～11時00分', A, HARD, '取消')); return page('抽選申込完了', '<main><h2>抽選申込完了</h2><button type="button">続けて申込</button></main>'); },
    elect: () => page('抽選結果', `<main><h2>抽選結果</h2><button type="button">落選した申込みはこちら</button>${(wins ?? []).join('')}<button type="button" onclick="const n=[...document.querySelectorAll('[data-on]')];if(n.length===1)location.href='wincheck?'+n[0].closest('div').innerText.match(/\\d+日/)[0]">確認</button><button type="button">選択解除</button></main>`),
    wincheck: () => page('内容確認', `<main><h2>内容確認</h2><div>No.1${A} ${wrongDay ?? '2月7日'}(日曜) 2027年</div><table><tr><th>利用時間</th><td>09時00分～11時00分</td></tr><tr><th>施設</th><td>ハード 1面</td></tr></table><select><option value="0">選択してください。</option><option value="5">テニス</option></select><input type="tel" class="n"><button type="button" onclick="if(!confirm('当選確定処理を行います。よろしいですか？'))return;fetch('final-win?'+document.querySelector('select').value+','+document.querySelector('.n').value).then(()=>{location.href='windone'})">確認</button></main>`),
    windone: () => page('確認完了', '<main><h2>確認完了</h2><button type="button" onclick="fetch(\'final-pay\')">オンライン支払いへ</button></main>'),
  };
  const prepare = (ctx) => ctx.route('**/*', (r) => {
    const u = r.request().url();
    if (!u.startsWith(BASE)) { st.external.push(u); return r.abort(); }
    const name = u.slice(BASE.length);
    if (name.startsWith('final')) { st.final.push(name); return r.fulfill({ body: '' }); }
    return handlers[name.split('?')[0]] ? r.fulfill({ contentType: 'text/html; charset=utf-8', body: handlers[name.split('?')[0]]() }) : r.fulfill({ status: 404, body: '' });
  });
  return { st, prepare };
}

async function until(fn, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > end) throw new Error('超时'); await new Promise((r) => setTimeout(r, 50)); }
}
function make(t, opts) {
  const f = fake(opts); const counts = [], booked = [], need = [], applied = [], wins = [];
  const a = createAssistant({ headless: true, prepare: f.prepare, pollMs: 150, askAfterMs: 600, onBooked: (x) => booked.push(x), onNeedUser: (m) => need.push(m), onCounts: (c) => counts.push(...c), onApplied: (l) => applied.push(l), onWins: (l) => wins.push(l) });
  t.after(() => a.close());
  const signIn = async () => { await until(() => a.state.phase === 'login'); f.st.loggedIn = true; await a.page.goto(BASE + 'index.jsp'); };
  return { a, applied, wins, counts, booked, need, signIn, ...f };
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
const wish = { court: 'A', date: '2027-02-06', hour: 9 };
const run = async (t, opts, go = (a) => a.lottery(wish)) => { const m = make(t, opts); go(m.a); await m.signIn(); await until(() => !['working', 'login'].includes(m.a.state.phase), 40_000); return m; };
const press = (a, label) => { a.page.once('dialog', (d) => d.accept()); return a.page.locator('main button', { hasText: label }).first().click(); };
const other = (no, day = '2月13日', time = '19時00分～21時00分', place = A, cat = HARD) => entry(no, day, time, place, cat, '取消');
test('抽选：全部选好就停下不提交，用户自己提交后记下来', async (t) => {
  const { a, st, counts, applied } = await run(t, { applied: [other(1)] });
  assert.equal(a.state.phase, 'confirm', a.state.message); assert.equal(a.busy, false);
  await new Promise((r) => setTimeout(r, 800));
  assert.deepEqual(st.final, []); assert.equal(await a.page.locator('#no').inputValue(), '2'); // 停在确认页，第 2 件已选好
  assert.deepEqual(counts.at(-1), { ...wish, courts: 4, applicants: 80 }); assert.equal(counts.length, 8);
  await press(a, '申込み'); await until(() => a.state.phase === 'done');
  assert.deepEqual(st.final, ['final-lottery?2']); assert.deepEqual(st.external, []);
  assert.deepEqual(applied.at(-1), [{ court: 'A', category: HARD, date: '2027-02-13', hour: 19, no: 1 }, { ...wish, category: HARD, no: 2 }]);
});
test('抽选：用户自己改了时间，就按实际提交的记', async (t) => {
  const { a, applied } = await run(t, {});
  assert.equal(a.state.phase, 'confirm', a.state.message);
  await a.page.evaluate(() => { for (const n of document.querySelectorAll('main td')) if (n.textContent.includes('09時')) n.innerHTML = '<span class="sp">利用時間：</span>17時00分～19時00分'; });
  await new Promise((r) => setTimeout(r, 500));
  await press(a, '申込み'); await until(() => a.state.phase === 'done');
  assert.deepEqual(applied.at(-1), [{ ...wish, hour: 17, category: HARD, no: 1 }]);
});
for (const [name, opts, msg] of [
  ['已有 2 件（含其他公园）', { applied: [other(1), other(2, '2月14日', undefined, '大井ふ頭中央海浜公園')] }, /2 件/],
  ['这个时段申请过', { applied: [other(1, '2月6日', '09時00分～11時00分')] }, /已经申请过/],
  ['看不懂已有申请', { applied: ['<div>状態：受付中 有明</div>'] }, /没看懂/],
  ['还没开放', { lotteryOpen: false }, /没有开放/],
  ['确认页日期不同', { wrongDay: '2月16日' }, /对不上/],
]) test(`抽选：${name}时不提交`, { timeout: 60_000 }, async (t) => {
  const { a, st } = await run(t, opts);
  assert.equal(a.state.phase, 'handover'); assert.match(a.state.message, msg); assert.deepEqual(st.final, []);
});
test('只核对申请时不提交任何东西', async (t) => {
  const { a, st, applied } = await run(t, { applied: [other(1)] }, (x) => x.applied());
  assert.equal(a.state.phase, 'confirm'); assert.equal(applied[0].length, 1); assert.deepEqual(st.final, []);
});
const won = ['2月6日', '2月7日'].map((d) => entry('', d, '09時00分～11時00分', A, HARD, '選択').replace('受付中', '当選'));
test('抽选结果：只读取，不确认', async (t) => {
  const { a, st, wins } = await run(t, { wins: won }, (x) => x.results());
  assert.equal(a.state.phase, 'confirm', a.state.message); assert.equal(wins[0].length, 2); assert.deepEqual(st.final, []);
});
test('中签确认：选对那一件、填好人数就停下，用户确认后记为预约', async (t) => {
  const s = { ...wish, date: '2027-02-07' };
  const { a, st, booked } = await run(t, { wins: won }, (x) => x.confirmWin(s, 4));
  assert.equal(a.state.phase, 'confirm', a.state.message); assert.deepEqual(st.final, []);
  await press(a, '確認'); await until(() => a.state.phase === 'done');
  assert.deepEqual(st.final, ['final-win?5,4']); assert.deepEqual(booked, [[s]]);
});
test('中签确认：确认页内容不同就不确认', async (t) => {
  const { a, st, booked } = await run(t, { wins: won, wrongDay: '2月8日' }, (x) => x.confirmWin({ ...wish, date: '2027-02-07' }, 4));
  assert.equal(a.state.phase, 'handover'); assert.deepEqual(st.final, []); assert.equal(booked.length, 0);
});
