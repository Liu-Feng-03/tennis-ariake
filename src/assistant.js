// 预约 / 抽选助手：打开可见的 Chrome，由用户登录。
// 预约：用户在看板上同意后，核对确认页与同意的内容完全一致才点「予約」。
// 抽选：不点「申込み」「確認」。
// 不读取、不保存账号密码；「我不是机器人」由用户本人勾选；除两句固定的预约提示外，网站弹窗都留给用户。
import { COURTS } from './logic.js';
import { HOME, openBrowser, searchWeek } from './site.js';

const LOGIN_TIMEOUT = 10 * 60e3;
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
 * 在「予約内容確認」页内运行：核对每一条预约，填人数，标记提交按钮。
 * 返回问题说明；一切吻合时返回 null。不点击任何按钮。
 */
export function fillConfirmPage({ slots, people }) {
  const visible = (e) => e.offsetParent !== null;
  const text = document.body.innerText.normalize('NFKC').replace(/\s+/g, '');
  const blocks = text.split(/No\.\d+/).slice(1);
  if (blocks.length !== slots.length) return '确认页的预约条数和你同意的不一样';
  const left = [...blocks];
  for (const s of slots) {
    const [y, m, d] = s.date.split('-').map(Number);
    const i = left.findIndex((b) => b.includes('有明') && b.includes('テニス' + s.court)
      && new RegExp(`(^|\\D)0?${m}月0?${d}日`).test(b) && b.includes(`${y}年`)
      && new RegExp(`利用時間0?${s.hour}時(00分)?[~〜-]`).test(b) && /利用面数1面/.test(b));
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
  const submit = [...root.querySelectorAll('button')].filter((b) => visible(b) && b.textContent.trim() === '予約');
  if (submit.length !== 1) return '没认出提交按钮';
  submit[0].setAttribute('data-ariake-submit', '');
  return null;
}

export function createAssistant({ onCounts = () => {}, onBooked = () => {}, onNeedUser = () => {}, headless = false, prepare, pollMs = 1500, askAfterMs = 12_000 } = {}) {
  let session = null; // { browser, page }
  let onDialog = null; // 只在提交预约期间设置
  let run = 0;
  let state = { phase: 'idle', message: '' };

  async function getPage() {
    if (session?.browser.isConnected() && !session.page.isClosed()) return session.page;
    await session?.browser.close().catch(() => {});
    const { browser, context } = await openBrowser({ headless });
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
      setTimeout(() => window.doAction(document.form1, window[name]), 0);
      return true;
    }, action);
    if (!ok) throw new HandOver('没找到网站菜单，请在窗口里手动继续');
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

    let asked = '';
    const ask = (m) => {
      if (asked === m || !alive()) return;
      asked = m;
      say('login', m); onNeedUser(m);
    };
    const flat = (t) => t.normalize('NFKC').replace(/\s+/g, '');
    // 用户已在看板上同意，所以网站这两句固定提示由工具确认；其他提示一律留给用户
    onDialog = (d) => {
      const text = flat(d.message());
      const known = (d.type() === 'confirm' && text === '予約申込処理を行います。よろしいですか?')
        || (d.type() === 'alert' && /^確認のため、チェックを入れてから、再度「予約」ボタンをクリックしてください。?$/.test(text));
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
        if (!alive()) return;
        if (page.isClosed()) throw new HandOver('窗口已关闭，不确定预约是否成功，请到网站「予約の確認」查看');
        const now = await peek(page, () => {
          const has = (t) => document.title.includes(t) || [...document.querySelectorAll('h1,h2,h3')].some((h) => h.textContent.includes(t));
          const box = document.querySelector('iframe[src*="recaptcha"]');
          const answer = document.querySelector('[name="g-recaptcha-response"]');
          if (box && answer && !window.ariakeWatch) {
            window.ariakeWatch = true;
            box.scrollIntoView({ block: 'center' });
            document.addEventListener('click', (e) => {
              if (e.target.closest?.('button')?.textContent.trim() === '予約') window.ariakeSent = true;
            }, true);
          }
          // 只看用户是否已经勾选完成，不读取内容
          return { done: has('予約完了'), captcha: Boolean(box && answer), ticked: Boolean(answer?.value), sent: Boolean(window.ariakeSent) };
        });
        if (now?.done) break;
        if (now?.captcha && !now.sent) {
          if (!now.ticked) ask('请在 Chrome 窗口里勾选「私はロボットではありません」，勾完后我会继续提交');
          else {
            const changed = await page.evaluate(fillConfirmPage, { slots, people });
            if (changed) throw new HandOver(`${changed}，所以没有提交。请在窗口里核对后自己决定`);
            if (!alive()) return;
            say('working', '已勾选，正在提交');
            await submit();
          }
        } else if (!asked && Date.now() - started > askAfterMs) ask('网站还没有返回结果，请看一下 Chrome 窗口');
        if (Date.now() - started > LOGIN_TIMEOUT) throw new HandOver('没有看到预约完成，请到网站「予約の確認」查看，不要重复预约');
        await sleep(pollMs);
      }
    } finally {
      onDialog = null;
    }
    onBooked(slots);
    say('done', '预约成功。确认邮件会发到你登记的邮箱');
  }

  async function lotteryFlow(page, wish, say) {
    const court = COURTS[wish.court];
    say('working', '已登录，正在打开抽选申请页');
    await menu(page, 'gLotWOpeLotSearchAction');
    const row = page.locator('tr', { hasText: court.category }).filter({ has: page.locator('button', { hasText: '申込' }) });
    try { await row.first().waitFor({ timeout: 20_000 }); } catch {
      throw new HandOver('抽选现在没有开放申请，或页面和预想不同，请在窗口里确认');
    }
    await row.first().locator('button', { hasText: '申込' }).first().click();

    // 选公园：选项文字里含「有明」和场地字母
    const pick = await page.waitForFunction((letter) => {
      for (const [i, s] of [...document.querySelectorAll('select')].entries()) {
        const o = [...s.options].find((x) => x.text.includes('有明') && x.text.normalize('NFKC').includes('テニス' + letter));
        if (o) return { i, value: o.value };
      }
      return null;
    }, wish.court, { timeout: 20_000 }).then((h) => h.jsonValue()).catch(() => null);
    if (!pick) throw new HandOver('已打开申请页，但没找到有明的选项，请在窗口里自己选');
    await page.locator('select').nth(pick.i).selectOption(pick.value);

    const day = wish.date.replaceAll('-', '');
    for (let week = 0; week < 6; week++) {
      await sleep(pollMs);
      const seen = await peek(page, () => [...document.querySelectorAll('td')]
        .filter((c) => /^\d{8}_\d+$/.test(c.id)).map((c) => {
          const m = c.innerText.normalize('NFKC').match(/(\d+)\s*\/\s*(\d+)/);
          const hour = parseInt(c.closest('tr').cells[0].innerText.normalize('NFKC'), 10);
          return { id: c.id, hour, courts: m && +m[1], applicants: m && +m[2] };
        })) ?? [];
      onCounts(seen.filter((c) => c.courts !== null && !Number.isNaN(c.hour)).map((c) => ({
        court: wish.court, date: `${c.id.slice(0, 4)}-${c.id.slice(4, 6)}-${c.id.slice(6, 8)}`,
        hour: c.hour, courts: c.courts, applicants: c.applicants,
      })));
      const hit = seen.find((c) => c.id.startsWith(day + '_') && c.hour === wish.hour);
      if (hit) {
        await page.click(`[id="${hit.id}"]`, { noWaitAfter: true });
        say('confirm', `已选 ${wish.date} ${wish.hour}:00。请核对页面下方的内容，后面两次「申込み」都由你点`);
        return;
      }
      const next = page.locator('#next-week:visible');
      if (!(await next.count())) break;
      await next.click();
    }
    throw new HandOver(`已打开申请页，请在窗口里自己选 ${wish.date} ${wish.hour}:00`);
  }

  async function resultsFlow(page, say) {
    await menu(page, 'gLotWTransLotElectListAction');
    say('confirm', '已打开抽选结果。如果中签，请由你选择并点「確認」');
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
    lottery: (wish) => start((p, say) => lotteryFlow(p, wish, say)),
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
