// 预约 / 抽选助手：打开可见的 Chrome，由用户登录。
// 预约：用户在看板上同意后，核对确认页与同意的内容完全一致才点「予約」。
// 抽选申请、中签确认：只把要选的选好、填好，停在确认页；最后的「申込み」「確認」和机器人验证都由用户自己操作。
// 不读取、不保存账号密码；「我不是机器人」由用户本人勾选；除几句固定的确认提示外，网站弹窗都留给用户。
import { COURTS, lotteryProblem } from './logic.js';
import { HOME, openBrowser, searchWeek } from './site.js';

const LOGIN_TIMEOUT = 10 * 60e3;
const WATCH_USER = 30 * 60e3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 需要用户接手的情况，消息直接显示给用户 */
class HandOver extends Error {}

/** 页面正弹出对话框时 evaluate 会卡住，所以加时限 */
const peek = (page, fn, arg) => Promise.race([
  page.evaluate(fn, arg).catch(() => null),
  sleep(3000).then(() => null),
]);

/** 只判断是否已登录，不取出利用者番号 */
export const isLoggedIn = (page) => peek(page, () => {
  if (document.querySelector('input[type=password]')) return false;
  return /利用者番号[：:]\s*\d+/.test(document.body.textContent)
    || [...document.querySelectorAll('a,button')].some((e) => e.textContent.includes('ログアウト'));
});

/**
 * 在「予約内容確認」页（和中签后的「内容確認」页）内运行：核对每一条预约，填人数，标记提交按钮。
 * 返回问题说明；一切吻合时返回 null。不点击任何按钮。
 */
export function fillConfirmPage({ slots, people, button = '予約', faces = true }) {
  const visible = (e) => e.offsetParent !== null;
  const text = document.body.innerText.normalize('NFKC').replace(/\s+/g, '');
  const blocks = text.split(/No\.\d+/).slice(1);
  if (blocks.length !== slots.length) return '确认页的预约条数和你同意的不一样';
  const left = [...blocks];
  for (const s of slots) {
    const [y, m, d] = s.date.split('-').map(Number);
    const i = left.findIndex((b) => b.includes('有明') && b.includes('テニス' + s.court)
      && new RegExp(`(^|\\D)0?${m}月0?${d}日`).test(b) && b.includes(`${y}年`)
      && new RegExp(`利用時間0?${s.hour}時(00分)?[~〜-]`).test(b) && (!faces || /利用面数1面/.test(b)));
    if (i < 0) return '确认页的场地、日期或时间和你同意的对不上';
    left.splice(i, 1);
  }
  const root = document.querySelector('main') ?? document.body;
  const inputs = [...root.querySelectorAll('input:not([type]),input[type=text],input[type=tel],input[type=number]')].filter(visible);
  if (inputs.length !== slots.length) return '没认出人数输入框';
  for (const sel of [...root.querySelectorAll('select')].filter(visible)) {
    const tennis = [...sel.options].filter((o) => o.text.includes('テニス'));
    if (tennis.length !== 1) return '没认出种目选项';
    sel.value = tennis[0].value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
  for (const i of inputs) {
    i.value = String(people);
    for (const t of ['input', 'change', 'blur']) i.dispatchEvent(new Event(t, { bubbles: true }));
  }
  const submit = [...root.querySelectorAll('button')].filter((b) => visible(b) && b.textContent.trim() === button);
  if (submit.length !== 1) return '没认出提交按钮';
  submit[0].setAttribute('data-ariake-submit', '');
  return null;
}

/** 在「抽選申込み確認」页内运行：核对内容，选还没用过的申込番号，不提交。有问题时返回说明 */
export function fillLotteryPage({ slot, category, used }) {
  const visible = (e) => e.offsetParent !== null;
  const flat = (t) => t.normalize('NFKC').replace(/\s+/g, '');
  const root = document.querySelector('main') ?? document.body;
  const text = flat(root.textContent); // 电脑版页面把「利用時間：」等小标题藏起来，所以读全部文字
  const [y, m, d] = slot.date.split('-').map(Number);
  const same = text.includes(flat(category)) && text.includes('有明テニス' + slot.court)
    && (text.match(/\d+月\d+日/g) ?? []).length === 1 && new RegExp(`(^|\\D)0?${m}月0?${d}日`).test(text) && text.includes(`${y}年`)
    && new RegExp(`利用時間:?0?${slot.hour}時(00分)?[~〜-]`).test(text) && /利用面数:?1面/.test(text);
  if (!same) return '确认页的场地、日期或时间和你同意的对不上';
  const selects = [...root.querySelectorAll('select')].filter((s) => visible(s) && [...s.options].some((o) => /[12]件目/.test(flat(o.text))));
  if (selects.length !== 1) return '没认出申込番号';
  const free = [...selects[0].options].find((o) => { const n = /([12])件目/.exec(flat(o.text)); return n && !o.disabled && !used.includes(Number(n[1])); });
  if (!free) return '没有可用的申込番号';
  selects[0].value = free.value;
  selects[0].dispatchEvent(new Event('change', { bubbles: true }));
  return null;
}

/** 确认页上现在显示的是哪一件（用户可能自己改过）；看不懂返回 null */
export function readShown() {
  const root = document.querySelector('main') ?? document.body;
  const t = root.textContent.normalize('NFKC').replace(/\s+/g, '');
  const days = t.match(/\d{1,2}月\d{1,2}日/g) ?? [], day = /(\d{1,2})月(\d{1,2})日/.exec(t), year = /(\d{4})年/.exec(t);
  const court = /有明テニス([ABC])/.exec(t), time = /利用時間:?(\d{1,2})時/.exec(t);
  if (days.length !== 1 || !year || !court || !time) return null;
  const choice = [...root.querySelectorAll('select')].map((s) => /([12])件目/.exec(s.selectedOptions[0]?.text.normalize('NFKC') ?? '')).find(Boolean);
  return { court: court[1], date: `${year[1]}-${day[1].padStart(2, '0')}-${day[2].padStart(2, '0')}`, hour: Number(time[1]), no: choice ? Number(choice[1]) : null };
}

/**
 * 在「抽選申込みの確認」或「抽選結果」页内运行：每个按钮（取消 / 選択）对应一件，读出内容。看不懂就返回 null，不猜。
 * pick：给这一件的按钮做标记，供之后点击。
 */
export function readEntries({ label, pick = null }) {
  const flat = (t) => t.normalize('NFKC').replace(/\s+/g, '');
  const root = document.querySelector('main') ?? document.body;
  const text = flat(root.innerText);
  const isButton = (e) => e.offsetParent !== null && e.textContent.trim() === label;
  const buttons = [...root.querySelectorAll('button,a')].filter(isButton);
  if (label === '取消' ? (text.match(/受付中/g) ?? []).length !== buttons.length : !buttons.length && text.includes('有明')) return null;
  const out = [];
  for (const b of buttons) {
    let box = b, t = '', day, time;
    while (box && box !== root.parentElement) {
      t = flat(box.innerText); day = /(\d{1,2})月(\d{1,2})日/.exec(t); time = /(\d{1,2})時\d{2}分[~〜-]/.exec(t);
      if (day && time) break;
      box = box.parentElement;
    }
    const year = /(\d{4})年/.exec(t);
    if (!day || !time || !year || [...box.querySelectorAll('button,a')].filter(isButton).length !== 1) return null;
    const no = /申込番号:?(\d)/.exec(t) ?? /^(\d)(?!\d)/.exec(t);
    const e = {
      court: /有明テニス([ABC])/.exec(t)?.[1] ?? null,
      category: ['テニス（ハード）', 'テニス（人工芝）'].find((c) => t.includes(flat(c))) ?? null,
      date: `${year[1]}-${day[1].padStart(2, '0')}-${day[2].padStart(2, '0')}`, hour: Number(time[1]), no: no ? Number(no[1]) : null,
    };
    if (pick && e.court === pick.court && e.date === pick.date && e.hour === pick.hour) b.setAttribute('data-ariake-pick', '');
    out.push(e);
  }
  return out;
}

export function createAssistant({ onCounts = () => {}, onApplied = () => {}, onWins = () => {}, onBooked = () => {}, onNeedUser = () => {}, headless = false, prepare, open = openBrowser, pollMs = 1500, askAfterMs = 12_000 } = {}) {
  let session = null; // { browser, page }
  let onDialog = null; // 只在提交期间设置
  let run = 0;
  let state = { phase: 'idle', message: '' };

  async function getPage() {
    if (session?.browser.isConnected() && !session.page.isClosed()) return session.page;
    await session?.browser.close().catch(() => {});
    const { browser, context } = await open({ headless });
    await prepare?.(context);
    const page = await context.newPage();
    // 有监听器时 Playwright 不会自动关闭对话框，留给用户自己点
    page.on('dialog', (d) => onDialog?.(d));
    session = { browser, page };
    return page;
  }

  async function login(page, say, alive) {
    if (await isLoggedIn(page)) return;
    await page.goto(HOME);
    if (await isLoggedIn(page)) return;
    await page.click('#btn-login');
    say('login', '请在打开的 Chrome 窗口里登录，登录后我会继续');
    const deadline = Date.now() + LOGIN_TIMEOUT;
    while (!(await isLoggedIn(page))) {
      if (!alive()) return;
      if (page.isClosed()) throw new HandOver('浏览器窗口已关闭，操作取消');
      if (Date.now() > deadline) throw new HandOver('等了 10 分钟还没登录，请重新开始');
      await sleep(pollMs);
    }
  }

  /** 调用网站菜单自身的跳转函数 */
  async function menu(page, action) {
    const ok = await peek(page, (name) => {
      if (typeof window.doAction !== 'function' || !window[name]) return false;
      window.ariakeOld = true;
      setTimeout(() => window.doAction(document.form1, window[name]), 0);
      return true;
    }, action);
    if (!ok) throw new HandOver('没找到网站菜单，请在窗口里手动继续');
    // 等新页面，免得把旧页面当成结果
    await page.waitForFunction(() => !window.ariakeOld && document.readyState !== 'loading', null, { timeout: 20_000 })
      .catch(() => { throw new HandOver('网站没有打开下一页，请看一下 Chrome 窗口'); });
  }

  const waitTitle = (page, title) => page.waitForFunction((t) => document.title.includes(t)
    || [...document.querySelectorAll('h1,h2,h3')].some((h) => h.textContent.includes(t)), title, { timeout: 20_000 });

  /** 点一个只是进入下一页的按钮；网站弹出提示时交给用户 */
  async function pressTo(page, label, title, stuck) {
    const popup = page.waitForEvent('dialog', { timeout: 20_000 }).then(() => 'dialog', () => 'none');
    const arrived = waitTitle(page, title).then(() => 'ok', () => 'none');
    const n = await peek(page, (t) => {
      const list = [...(document.querySelector('main') ?? document.body).querySelectorAll('button')].filter((b) => b.offsetParent && b.textContent.trim() === t);
      if (list.length === 1) setTimeout(() => list[0].click(), 0);
      return list.length;
    }, label);
    if (n !== 1 || await Promise.race([popup, arrived]) !== 'ok') throw new HandOver(stuck);
  }

  /** 点已标记的提交按钮，等到完成画面。返回 false 表示用户中途取消 */
  async function submitAndWait(page, { button, fill, arg, confirmText, doneTitle, check }, say, alive) {
    let asked = '';
    const ask = (m) => {
      if (asked === m || !alive()) return;
      asked = m;
      say('login', m); onNeedUser(m);
    };
    const flat = (t) => t.normalize('NFKC').replace(/\s+/g, '');
    // 用户已在看板上同意，所以网站的固定确认提示由工具确认；其他提示一律留给用户
    onDialog = (d) => {
      const text = flat(d.message());
      const known = (d.type() === 'confirm' && text === confirmText)
        || (d.type() === 'alert' && text.replace(/。$/, '') === `確認のため、チェックを入れてから、再度「${button}」ボタンをクリックしてください`);
      if (known && alive()) d.accept().catch(() => {});
      else ask('网站弹出了提示，请在 Chrome 窗口里看清后自己决定');
    };
    // 每个页面只提交一次；用户自己点了也算
    const submit = () => peek(page, () => {
      const b = document.querySelector('[data-ariake-submit]');
      if (!b || window.ariakeSent) return;
      window.ariakeSent = true;
      setTimeout(() => b.click(), 0);
    });
    try {
      await submit();
      const started = Date.now();
      for (;;) {
        if (!alive()) return false;
        if (page.isClosed()) throw new HandOver('窗口已关闭，不确定是否成功，请到网站「' + check + '」查看');
        const now = await peek(page, ([button, doneTitle]) => {
          const has = (t) => document.title.includes(t) || [...document.querySelectorAll('h1,h2,h3')].some((h) => h.textContent.includes(t));
          const box = document.querySelector('iframe[src*="recaptcha"]');
          const answer = document.querySelector('[name="g-recaptcha-response"]');
          if (box && answer && !window.ariakeWatch) {
            window.ariakeWatch = true;
            box.scrollIntoView({ block: 'center' });
            document.addEventListener('click', (e) => {
              if (e.target.closest?.('button')?.textContent.trim() === button) window.ariakeSent = true;
            }, true);
          }
          // 只看用户是否已经勾选完成，不读取内容
          return { done: has(doneTitle), captcha: Boolean(box && answer), ticked: Boolean(answer?.value), sent: Boolean(window.ariakeSent) };
        }, [button, doneTitle]);
        if (now?.done) break;
        if (now?.captcha && !now.sent) {
          if (!now.ticked) ask('请在 Chrome 窗口里勾选「私はロボットではありません」，勾完后我会继续提交');
          else {
            const changed = await page.evaluate(fill, arg);
            if (changed) throw new HandOver(`${changed}，所以没有提交。请在窗口里核对后自己决定`);
            if (!alive()) return false;
            say('working', '已勾选，正在提交');
            await submit();
          }
        } else if (!asked && Date.now() - started > askAfterMs) ask('网站还没有返回结果，请看一下 Chrome 窗口');
        if (Date.now() - started > LOGIN_TIMEOUT) throw new HandOver(`没有看到完成画面，请到网站「${check}」查看，不要重复提交`);
        await sleep(pollMs);
      }
    } finally {
      onDialog = null;
    }
    return true;
  }

  /** 已停在填好的确认页：只看不点，用户自己提交后记下来。同一窗口里接着申请下一件也能记到 */
  async function watchUser(page, { confirmTitle, doneTitle, onDone }, alive) {
    await peek(page, () => { document.querySelector('#btn-go')?.scrollIntoView({ block: 'center' }); });
    const end = Date.now() + WATCH_USER;
    let shown = null;
    while (alive() && !page.isClosed() && Date.now() < end) {
      const now = await peek(page, ([c, d]) => {
        const has = (t) => [...document.querySelectorAll('h1,h2,h3')].some((h) => h.textContent.includes(t));
        return { confirm: has(c), done: has(d) };
      }, [confirmTitle, doneTitle]);
      if (now?.confirm) shown = await peek(page, readShown) ?? shown;
      else if (now?.done && shown && alive()) { onDone(shown); shown = null; }
      await sleep(Math.min(pollMs, 500));
    }
  }

  async function bookFlow(page, slots, people, say, alive) {
    say('working', '已登录，正在选时段');
    if (!(await page.locator('#purpose-home').count())) {
      await menu(page, 'gRsvWOpeHomeAction');
      await page.waitForSelector('#purpose-home', { state: 'attached' });
    }
    await searchWeek(page, slots[0].court, slots[0].date);
    for (const s of slots) {
      const day = s.date.replaceAll('-', '');
      const id = await page.evaluate(([d, hour]) => {
        const row = [...document.querySelectorAll('#week-info tr')]
          .find((r) => parseInt(r.cells[0]?.innerText.normalize('NFKC'), 10) === hour);
        const cell = [...(row?.cells ?? [])].find((c) => c.id.startsWith(d + '_'));
        return cell?.classList.contains('available') ? cell.id : null;
      }, [day, s.hour]);
      if (!id) throw new HandOver(`${s.date} ${s.hour}:00 已经没有空位，没有继续。可以在窗口里另选`);
      await page.click(`[id="${id}"]`);
      await page.waitForFunction((c) => Number(document.getElementById('S_' + c)?.value) > 0, id);
    }
    // 空位页的「予約」只是进入「予約内容確認」页，不会提交
    const next = page.locator('#btn-go:visible').filter({ hasText: '予約' });
    if (await next.count() !== 1) throw new HandOver('时段已选好，请在窗口里点「予約」继续');
    // 点击后网站可能弹出提示；一旦弹出就立即交给用户，不替用户回答
    const popup = page.waitForEvent('dialog', { timeout: 20_000 }).then(() => 'dialog', () => 'none');
    const arrived = page.waitForFunction(() => document.title.includes('予約内容確認')
      || [...document.querySelectorAll('h1,h2,h3')].some((h) => h.textContent.includes('予約内容確認')), null, { timeout: 20_000 })
      .then(() => 'ok', () => 'none');
    await peek(page, () => {
      const b = [...document.querySelectorAll('#btn-go')].find((e) => e.offsetParent && e.textContent.includes('予約'));
      setTimeout(() => b.click(), 0);
    });
    if (await Promise.race([popup, arrived]) !== 'ok') {
      throw new HandOver('时段已选好。网站可能弹出了提示（例如 4 天内取消会记罚分），请在窗口里看清后自己决定');
    }
    say('working', '正在核对确认页');
    const problem = await page.evaluate(fillConfirmPage, { slots, people });
    if (problem) throw new HandOver(`${problem}，所以没有提交。请在窗口里核对后自己决定`);
    if (!alive()) return; // 用户在最后一刻取消

    if (!await submitAndWait(page, {
      button: '予約', fill: fillConfirmPage, arg: { slots, people }, confirmText: '予約申込処理を行います。よろしいですか?', doneTitle: '予約完了', check: '予約の確認',
    }, say, alive)) return;
    onBooked(slots);
    say('done', '预约成功。确认邮件会发到你登记的邮箱');
  }

  /** 打开「抽選申込みの確認」或「抽選結果」，读出列表；看不懂时返回 null */
  async function openList(page, action, title, args) {
    await menu(page, action);
    await waitTitle(page, title).catch(() => { throw new HandOver(`没有打开「${title}」，请看一下 Chrome 窗口`); });
    return page.evaluate(readEntries, args);
  }
  const openApplied = (page) => openList(page, 'gLotWTransLotCancelListAction', '抽選申込みの確認', { label: '取消' });

  async function appliedFlow(page, say) {
    say('working', '已登录，正在读取你的抽选申请');
    const list = await openApplied(page);
    if (!list) throw new HandOver('没看懂申请列表，请在窗口里查看');
    onApplied(list);
    say('confirm', `官网上有 ${list.length} 件抽选申请。要取消的话，请在窗口里点「取消」，之后再核对一次`);
  }

  async function lotteryFlow(page, wish, say, alive) {
    const court = COURTS[wish.court];
    say('working', '已登录，正在看你已经申请了什么');
    const before = await openApplied(page);
    if (!before) throw new HandOver('没看懂已有的申请，所以没有继续。请在窗口里查看');
    onApplied(before);
    const problem = lotteryProblem(wish, before);
    if (problem) throw new HandOver(`${problem}，没有提交`);
    if (!alive()) return;

    say('working', '正在选场地和时间');
    await menu(page, 'gLotWOpeLotSearchAction');
    const [ty, tm] = wish.date.split('-').map(Number);
    const opened = await page.waitForFunction(([category, target]) => {
      const flat = (t) => t.normalize('NFKC').replace(/\s+/g, '');
      const isApply = (b) => b.offsetParent && /^申込み?$/.test(b.textContent.trim());
      for (const b of [...document.querySelectorAll('button')].filter(isApply)) {
        let box = b;
        while (box && !flat(box.innerText).includes(target)) box = box.parentElement;
        if (box && [...box.querySelectorAll('button')].filter(isApply).length === 1 && flat(box.innerText).includes(flat(category))) { b.setAttribute('data-ariake-apply', ''); return true; }
      }
      return false;
    }, [court.category, `${ty}年${tm}月`], { timeout: 20_000 }).catch(() => null);
    if (!opened) throw new HandOver('抽选现在没有开放申请，或页面和预想不同，请在窗口里确认');

    // 找到后再单独点：边等边点的话，页面跳得快时会误以为没找到
    await peek(page, () => { const b = document.querySelector('[data-ariake-apply]'); setTimeout(() => b.click(), 0); });

    // 公园的选项里就写着「有明テニスＡ…」
    const park = await page.waitForFunction((letter) => {
      for (const [i, s] of [...document.querySelectorAll('select')].entries()) {
        const o = [...s.options].find((x) => x.text.normalize('NFKC').includes('有明テニス' + letter));
        if (o) return { i, value: o.value };
      }
      return null;
    }, wish.court, { timeout: 20_000 }).then((h) => h.jsonValue()).catch(() => null);
    if (!park) throw new HandOver('已打开申请页，但没找到有明的选项，没有提交。请在窗口里自己选');
    await page.locator('select').nth(park.i).selectOption(park.value);
    await sleep(pollMs); // 「施設」会先留着上一个公园的选项，稍后才换

    // 再选「施設」：选项会晚一点出来；网站自己选好、日历已出来时就不动
    const day = wish.date.replaceAll('-', '');
    const facility = await page.waitForFunction((i) => {
      const selects = [...document.querySelectorAll('select')];
      const at = selects.findIndex((s, n) => n > i && s.offsetParent !== null);
      if (at >= 0) {
        const real = [...selects[at].options].filter((o) => o.text.includes('テニス'));
        if (real.length > 1) return 'many';
        if (real.length === 1) return { at, value: real[0].value, chosen: selects[at].value === real[0].value };
        return null;
      }
      return document.querySelector('#usedate-table input[name=selectUseYMD]') ? 'none' : null;
    }, park.i, { timeout: 20_000 }).then((h) => h.jsonValue()).catch(() => 'many');
    if (facility === 'many') throw new HandOver('没认出「施設」的选项，没有提交。请在窗口里自己选');
    if (facility !== 'none' && !facility.chosen) await page.locator('select').nth(facility.at).selectOption(facility.value);

    // 格子本身没有日期：日期在表头的隐藏项里，时间在每行开头，格子里是「面数 / 申请数」
    const readCells = () => peek(page, () => {
      const table = document.querySelector('#usedate-table');
      const days = [...(table?.querySelectorAll('input[name=selectUseYMD]') ?? [])].map((i) => ({ day: i.value, col: i.closest('th,td').cellIndex }));
      return [...(table?.querySelectorAll('tbody tr') ?? [])].flatMap((r) => {
        const hour = parseInt(r.cells[0]?.innerText.normalize('NFKC'), 10);
        return days.filter(({ col }) => r.cells[col] && r.cells[col].tagName === 'TD').map(({ day, col }) => {
          const m = r.cells[col].innerText.normalize('NFKC').match(/(\d+)\s*\/\s*(\d+)/);
          return { day, hour, row: r.rowIndex, col, courts: m && +m[1], applicants: m && +m[2] };
        });
      });
    });
    let picked = false, last = '';
    for (let week = 0; week < 6 && !picked; week++) {
      let seen = [];
      for (let i = 0; i < 12; i++) { // 等这一周的日历出来
        await sleep(pollMs);
        seen = await readCells() ?? [];
        if (seen.length && seen[0].day !== last) break;
      }
      if (!seen.length || seen[0].day === last) break;
      last = seen[0].day;
      onCounts(seen.filter((c) => c.courts !== null && !Number.isNaN(c.hour)).map((c) => ({
        court: wish.court, date: `${c.day.slice(0, 4)}-${c.day.slice(4, 6)}-${c.day.slice(6, 8)}`,
        hour: c.hour, courts: c.courts, applicants: c.applicants,
      })));
      const hit = seen.find((c) => c.day === day && c.hour === wish.hour);
      if (hit) {
        if (!hit.courts) throw new HandOver(`${wish.date} ${wish.hour}:00 不接受抽选申请，没有提交`);
        await page.locator('#usedate-table tr').nth(hit.row).locator('th,td').nth(hit.col).click({ noWaitAfter: true });
        picked = true;
        break;
      }
      const next = page.locator('#next-week:visible');
      if (!(await next.count())) break;
      await next.click();
    }
    if (!picked) throw new HandOver(`没找到 ${wish.date} ${wish.hour}:00，没有提交。请在窗口里自己选`);
    if (!alive()) return;

    // 这个「申込み」只是进入「抽選申込み確認」页
    await sleep(pollMs);
    await pressTo(page, '申込み', '抽選申込み確認', '时段已选好，但没有进入确认页，还没有提交。请在窗口里看清后自己决定');
    say('working', '正在核对确认页');
    const arg = { slot: wish, category: court.category, used: before.filter((x) => x.category === court.category).map((x) => x.no) };
    const wrong = await page.evaluate(fillLotteryPage, arg);
    if (wrong) throw new HandOver(`${wrong}，所以没有提交。请在窗口里核对后自己决定`);
    if (!alive()) return;
    say('confirm', `${wish.date} ${wish.hour}:00 已全部选好，还没有提交。请在 Chrome 窗口里核对，点「申込み」并完成机器人验证`);
    let list = before;
    await watchUser(page, { confirmTitle: '抽選申込み確認', doneTitle: '抽選申込完了', onDone: (x) => {
      list = [...list, { ...x, category: COURTS[x.court].category }];
      onApplied(list);
      say('done', `你提交的 ${x.court} 场 ${x.date} ${x.hour}:00 已申请完成，记下来了`);
    } }, alive);
  }

  async function resultsFlow(page, say) {
    say('working', '已登录，正在读取抽选结果');
    const list = await openList(page, 'gLotWTransLotElectListAction', '抽選結果', { label: '選択' });
    if (!list) throw new HandOver('没看懂抽选结果，请在窗口里查看');
    onWins(list);
    say('confirm', list.length ? `有 ${list.length} 件中签还没确认，请在看板上决定要不要` : '没有等待确认的中签。落选的可以在窗口里点「落選した申込みはこちら」查看');
  }

  async function winFlow(page, slot, people, say, alive) {
    say('working', '已登录，正在找这件中签');
    const list = await openList(page, 'gLotWTransLotElectListAction', '抽選結果', { label: '選択', pick: slot });
    if (!list) throw new HandOver('没看懂抽选结果，没有确认。请在窗口里自己操作');
    onWins(list);
    if (await page.locator('[data-ariake-pick]').count() !== 1) throw new HandOver('官网上没有找到这件中签，没有确认');
    await page.click('[data-ariake-pick]', { noWaitAfter: true });
    await sleep(pollMs);
    await pressTo(page, '確認', '内容確認', '已选好这件中签，但没有进入确认页，还没有确认。请在窗口里看清后自己决定');
    const arg = { slots: [slot], people, button: '確認', faces: false };
    const wrong = await page.evaluate(fillConfirmPage, arg);
    if (wrong) throw new HandOver(`${wrong}，请在窗口里核对后自己决定，还没有确认`);
    if (!alive()) return;
    say('confirm', '这件中签已填好，还没有确认。请在 Chrome 窗口里核对，再点「確認」');
    await watchUser(page, { confirmTitle: '内容確認', doneTitle: '確認完了', onDone: ({ no, ...x }) => {
      onBooked([x]);
      say('done', '中签已确认，变成正式预约了');
    } }, alive);
  }

  function start(flow) {
    const id = ++run;
    const alive = () => id === run;
    const say = (phase, message) => { if (alive()) state = { phase, message }; };
    say('working', '正在打开浏览器');
    return (async () => {
      try {
        const page = await getPage();
        await page.bringToFront();
        await login(page, say, alive);
        if (alive()) await flow(page, say, alive);
      } catch (e) {
        if (!(e instanceof HandOver)) console.error('[助手]', e.message);
        const m = e instanceof HandOver ? e.message : '自动操作没有完成，请先看窗口里的状态，再决定是否重新开始';
        if (alive()) onNeedUser(m);
        say('handover', m);
      }
    })();
  }

  return {
    get state() { return state; },
    get busy() { return state.phase === 'working' || state.phase === 'login'; },
    book: (slots, people) => start((p, say, alive) => bookFlow(p, slots, people, say, alive)),
    lottery: (wish) => start((p, say, alive) => lotteryFlow(p, wish, say, alive)),
    applied: () => start((p, say) => appliedFlow(p, say)),
    confirmWin: (slot, people) => start((p, say, alive) => winFlow(p, slot, people, say, alive)),
    results: () => start((p, say) => resultsFlow(p, say)),
    async close() {
      run++;
      state = { phase: 'idle', message: '' };
      const b = session?.browser;
      session = null;
      await b?.close().catch(() => {});
    },
    /** 仅供测试 */
    get page() { return session?.page; },
  };
}
