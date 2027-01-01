import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as L from './logic.js';
import { scan } from './scanner.js';
import { sendMail } from './mail.js';
import { parseMail, applyMails, calendarTodo } from './sync.js';
import { openStore } from './store.js';
import { createAssistant } from './assistant.js';
import { upload } from './upload.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANUAL_COOLDOWN = 5 * 60e3;
const MAX_TRIES = 3; // 每个查询时刻最多试 3 次
const RETRY_GAP = 30 * 60e3;

function notifyMac(title, text) {
  if (process.platform !== 'darwin') return;
  // 文本作为参数传入，不拼进脚本
  execFile('osascript', ['-e', 'on run a', '-e', 'display notification (item 2 of a) with title (item 1 of a)', '-e', 'end run', title, text], () => {});
}

export function createApp({
  file = path.join(ROOT, 'data', 'state.json'), scanFn = scan, macFn = notifyMac, mailFn = sendMail,
  now = () => new Date(), assistant, publishFn = async () => {},
} = {}) {
  const store = openStore(file);
  const status = { scanning: false, error: null, tries: 0, triedFor: null, lastAttempt: 0 };
  assistant ??= createAssistant({
    onBooked: (slots) => {
      // 确认邮件可能比这里先到，已经记下的不重复加
      const has = new Set(store.data.bookings.filter((b) => !b.cancelledAt).map(L.slotKey));
      const taken = new Set(slots.map(L.slotKey));
      store.save({ wins: store.data.wins.filter((x) => !taken.has(L.slotKey(x))), bookings: [...store.data.bookings, ...slots.filter((x) => !has.has(L.slotKey(x))).map((x) => ({ ...x, at: now().toISOString() }))] });
      notifyFn('有明网球：预约成功', slots.map((x) => `${x.court} ${x.date.slice(5)} ${x.hour}:00`).join('、'));
    },
    onNeedUser: (message) => notifyFn('有明网球：需要你操作', message),
    // 官网上读到的申请和中签，每次整份替换
    onApplied: (list) => store.save({ applied: list, appliedAt: now().toISOString() }),
    onWins: (list) => store.save({ wins: list, winsAt: now().toISOString() }),
    onCounts: (list) => {
      if (!list.length) return;
      const fresh = new Set(list.map(L.slotKey));
      store.save({ lotteryCounts: [...store.data.lotteryCounts.filter((c) => !fresh.has(L.slotKey(c))), ...list] });
    },
  });
  const today = () => L.jstToday(now());
  const slotText = (x) => `${x.court} ${Number(x.date.slice(5, 7))}/${Number(x.date.slice(8))}（${'日一二三四五六'[L.weekday(x.date)]}）${x.hour}:00`;

  async function notifyFn(title, text) {
    const n = store.data.notify;
    if (n.mac) macFn(title, text);
    if (!n.mail) return;
    const body = `${text}\n\n预约请到官方网站登录：\nhttps://kouen.sports.metro.tokyo.lg.jp/web/index.jsp\n\n在这台 Mac 上也可以用看板预约：http://localhost:4780\n`;
    try { await mailFn(n.to, title, body); } catch (e) {
      console.error('[邮件]', e.message);
      if (!n.mac) macFn(title, text); // 邮件发不出时至少在 Mac 上提醒
      else macFn('有明网球：邮件没发出去', e.message);
    }
  }

  // 手机网页的数据跟着每次查询更新；发不出去不影响查询，连续失败只提醒一次
  let publishFailed = false;
  async function publish() {
    try { await publishFn(store.data); publishFailed = false; } catch (e) {
      console.error('[手机网页]', e.message);
      if (!publishFailed && store.data.notify.mac) macFn('有明网球：手机网页没更新', '空位没能上传，下次查询后会再试');
      publishFailed = true;
    }
  }

  async function runScan() {
    if (status.scanning) return;
    status.scanning = true;
    status.lastAttempt = now().getTime();
    const { config } = store.data;
    try {
      const slots = await scanFn(config.courts);
      const known = new Set(store.data.slots.filter((x) => x.count > 0).map(L.slotKey));
      const hits = L.matches(slots, store.data.config, today());
      store.save({ slots, scannedAt: now().toISOString() });
      status.error = null;
      publish();
      if (hits.length) {
        const fresh = hits.filter((x) => !known.has(L.slotKey(x)));
        const list = [...fresh, ...hits.filter((x) => known.has(L.slotKey(x)))].slice(0, 3)
          .map(slotText).join('、');
        notifyFn(`有明网球：${hits.length} 个符合条件的空位${fresh.length ? `，${fresh.length} 个新` : ''}`, `${list}${hits.length > 3 ? ' 等' : ''}。打开看板选择是否预约`);
      }
    } catch (e) {
      console.error('[查询]', e.message);
      status.error = '查询失败，网站可能在维护或暂时限制访问';
      if (status.tries === MAX_TRIES) notifyFn('有明网球：这次没查到', '网站可能在维护，下个时间会再查');
    } finally {
      status.scanning = false;
    }
  }

  /** 到点查询；电脑睡眠错过的，醒来后补查一次；失败隔 30 分钟再试 */
  function autoScan() {
    const { config, scannedAt } = store.data;
    if (!config.auto || status.scanning) return;
    const t = now().getTime();
    const { due } = L.scanTimes(L.effectiveTimes(config), t);
    if (Date.parse(scannedAt ?? 0) >= due) return;
    if (status.triedFor !== due) Object.assign(status, { triedFor: due, tries: 0 });
    if (status.tries >= MAX_TRIES || (status.tries > 0 && t - status.lastAttempt < RETRY_GAP)) return;
    status.tries++;
    runScan();
  }

  // 盯场：每 5 分钟只查一种场地的一周；到时间自动结束；失败间隔翻倍，连续 3 次停止
  const watching = { last: 0, fails: 0, free: new Set(), busy: false, found: null };
  const endWatch = (reason) => store.save({ watch: null, watchEnd: { reason, at: now().getTime() } });
  const watchDueAt = () => watching.last + L.WATCH_MIN * 60e3 * 2 ** watching.fails;
  async function runWatch() {
    const w = store.data.watch;
    const t = now().getTime();
    if (!w || status.scanning) return;
    const dates = w.dates.filter((d) => d >= today());
    if (t >= w.until || !dates.length) {
      endWatch('到时间，已自动结束');
      return notifyFn('有明网球：盯场结束', '到设定的时间了。需要的话可以在看板重新开始');
    }
    if (t < watchDueAt()) return;
    status.scanning = watching.busy = true;
    watching.last = t;
    try {
      const got = await scanFn([w.court], { weeks: [dates[0]] });
      const fresh = new Set(got.map(L.slotKey));
      store.save({ slots: [...store.data.slots.filter((x) => !fresh.has(L.slotKey(x))), ...got] });
      watching.fails = 0;
      if (store.data.watch !== w) return; // 查询途中用户停止或改了条件
      const free = got.filter((x) => x.count > 0 && dates.includes(x.date) && w.hours.includes(x.hour));
      const news = free.filter((x) => !watching.free.has(L.slotKey(x)));
      watching.free = new Set(free.map(L.slotKey));
      watching.found = free;
      if (news.length) notifyFn('有明网球：盯的场有空位了！', `${news.slice(0, 4).map((x) => `${slotText(x)} 剩${x.count}面`).join('、')}${news.length > 4 ? ' 等' : ''}`);
    } catch (e) {
      console.error('[盯场]', e.message);
      if (++watching.fails >= 3 && store.data.watch === w) {
        endWatch('连续 3 次查询失败，已停止');
        notifyFn('有明网球：盯场已停止', '连续 3 次查询失败，网站可能在维护或限制访问');
      }
    } finally {
      status.scanning = watching.busy = false;
    }
  }

  function tick() {
    autoScan();
    runWatch();
    const day = today();
    const msg = L.scheduleReminder(day);
    if (msg && store.data.lastReminder !== day) {
      store.save({ lastReminder: day });
      notifyFn('有明网球抽选', msg);
    }
  }

  function lotteryView() {
    const { applied, wins, wishes, appliedAt, winsAt } = store.data;
    const cycle = L.lotteryCycle(today()), shown = L.shownCycle(today());
    const mine = (l) => l.filter((x) => x.date.startsWith(shown.target)).map((x) => ({ ...x, fee: x.court ? L.estimateFee(x) : null }));
    return {
      cycle, shown, lotteryHours: L.lotteryHours(cycle.target), applied: mine(applied), wins: mine(wins), appliedAt, winsAt,
      wishFees: Object.fromEntries(wishes.map((x) => [L.slotKey(x), L.estimateFee(x)])),
    };
  }

  const view = () => ({
    today: today(), courts: L.COURTS, config: store.data.config,
    slots: store.data.slots, scannedAt: store.data.scannedAt,
    matches: L.matches(store.data.slots, store.data.config, today()).map((x) => ({ ...x, fee: L.estimateFee(x) })),
    fees: Object.fromEntries(store.data.slots.filter((x) => x.count > 0).map((x) => [L.slotKey(x), L.estimateFee(x)])),
    watch: store.data.watch && { ...store.data.watch, last: watching.last || null, next: watchDueAt(), busy: watching.busy, fails: watching.fails, found: watching.found }, watchEnd: store.data.watchEnd, now: now().getTime(), notify: store.data.notify, bookableUntil: L.bookableUntil(today()),
    people: store.data.people, bookings: store.data.bookings,
    syncedAt: store.data.syncedAt, calendarTodo: calendarTodo(store.data.bookings, today()),
    wishes: store.data.wishes, lotteryCounts: store.data.lotteryCounts,
    ...lotteryView(),
    scan: { scanning: status.scanning, error: status.error, nextAt: store.data.config.auto ? L.scanTimes(L.effectiveTimes(store.data.config), now().getTime()).next : null },
    assistant: assistant.state,
  });

  const startAssist = (fn) => {
    if (assistant.busy) throw new L.InputError('助手正在进行中，请先完成或取消');
    fn();
  };

  const inConfirm = () => {
    const { confirmFrom, confirmTo } = L.shownCycle(today());
    if (today() < confirmFrom || today() > confirmTo) throw new L.InputError(`抽选结果 ${confirmFrom}～${confirmTo} 才能查看和确认`);
  };

  const actions = {
    '/api/scan': () => {
      const wait = status.lastAttempt + MANUAL_COOLDOWN - now().getTime();
      if (status.scanning) throw new L.InputError('正在查询');
      if (wait > 0) throw new L.InputError(`为避免频繁访问，请 ${Math.ceil(wait / 60e3)} 分钟后再查`);
      runScan();
    },
    '/api/config': (b) => store.save({ config: L.checkConfig(b) }),
    '/api/watch': (b) => {
      const w = L.checkWatch(b, today(), now().getTime());
      // 不重置 last，反复开关也不会超过每 5 分钟一次
      Object.assign(watching, { fails: 0, free: new Set(), found: null });
      store.save({ watch: w });
      runWatch();
    },
    '/api/watch/stop': () => { if (store.data.watch) endWatch('你取消了'); },
    '/api/notify': (b) => {
      if (typeof b?.mac !== 'boolean' || typeof b.mail !== 'boolean') throw new L.InputError('通知设置无效');
      const to = typeof b.to === 'string' ? b.to.trim() : '';
      if ((to || b.mail) && (to.length > 200 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(to))) throw new L.InputError('请填写正确的邮箱地址');
      store.save({ notify: { mac: b.mac, mail: b.mail, to } });
    },
    '/api/notify/test': async () => {
      const n = store.data.notify;
      if (!n.mail) throw new L.InputError('请先打开邮件通知');
      try { await mailFn(n.to, '有明网球：测试', '收到这封就说明邮件通知设置好了。'); } catch (e) { throw new L.InputError(e.message); }
    },
    // 收下核对到的官网邮件（由 scripts/sync.js 提交），以它为准更新预约
    '/api/mails': (b) => {
      if (!Array.isArray(b?.mails) || b.mails.length > 100) throw new L.InputError('邮件列表无效');
      const events = b.mails.flatMap((m) => {
        const at = Date.parse(m?.date);
        if (typeof m?.subject !== 'string' || typeof m.text !== 'string' || !at) throw new L.InputError('邮件列表无效');
        return (parseMail(m) ?? []).map((e) => ({ ...e, at }));
      });
      const before = new Set(store.data.bookings.filter((x) => !x.cancelledAt).map((x) => x.at + L.slotKey(x)));
      const bookings = applyMails(store.data.bookings, events);
      store.save({ bookings, syncedAt: now().toISOString() });
      const gone = bookings.filter((x) => x.cancelledAt && before.has(x.at + L.slotKey(x)));
      if (gone.length && store.data.notify.mac) macFn('有明网球：预约已取消', gone.map(slotText).join('、'));
    },
    // 日历改好后记下日程编号；删除后清掉
    '/api/calendar': (b) => {
      const hit = store.data.bookings.find((x) => x.no && x.no === b?.no && x.date === b.date && x.hour === b.hour);
      if (!hit || (b.eventId !== null && !/^[\w@.-]{5,300}$/.test(b.eventId ?? ''))) throw new L.InputError('没有这条预约，或日程编号无效');
      store.save({ bookings: store.data.bookings.map((x) => (x === hit ? { ...x, eventId: b.eventId, cal: b.eventId ? 'added' : 'removed' } : x)) });
    },
    '/api/wishes': (b) => store.save({ wishes: L.checkWishes(b?.wishes, today()) }),
    // 只有看板上点了「同意并预约」才会带 approved，这是每次预约的授权
    '/api/book': (b) => {
      if (b?.approved !== true) throw new L.InputError('需要你先同意这次预约');
      const slots = L.checkBooking(b.slots, today());
      const people = L.checkPeople(b.people);
      startAssist(() => assistant.book(slots, people));
      store.save({ people });
    },
    // 抽选只帮忙选好，最后由用户自己在官网提交
    '/api/lottery': (b) => {
      const { applyFrom, applyTo } = L.lotteryCycle(today());
      if (today() < applyFrom || today() > applyTo) throw new L.InputError(`抽选 ${applyFrom} 才开始申请`);
      const [w] = L.checkWishes([b?.wish], today());
      const problem = L.lotteryProblem(w, store.data.applied.filter((x) => x.date.startsWith(w.date.slice(0, 7))));
      if (problem) throw new L.InputError(problem);
      startAssist(() => assistant.lottery(w));
    },
    '/api/applied': () => startAssist(() => assistant.applied()),
    '/api/results': () => { inConfirm(); startAssist(() => assistant.results()); },
    '/api/win': (b) => {
      inConfirm();
      const win = store.data.wins.find((x) => x.court && b?.slot && L.slotKey(x) === L.slotKey(b.slot));
      if (!win) throw new L.InputError('没有这件中签，请先打开抽选结果');
      const people = L.checkPeople(b.people);
      startAssist(() => assistant.confirmWin({ court: win.court, date: win.date, hour: win.hour }, people));
      store.save({ people });
    },
    '/api/cancel': () => assistant.close(),
  };

  const server = http.createServer(async (req, res) => {
    const send = (code, body, type = 'application/json') => {
      res.writeHead(code, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-frame-options': 'DENY' });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    // 只接受本机页面的请求，防止其他网站借浏览器操作本工具
    const host = req.headers.host ?? '';
    if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host)) return send(403, { error: '拒绝访问' });
    if (req.method === 'GET' && req.url === '/') return send(200, fs.readFileSync(path.join(ROOT, 'public', 'index.html')), 'text/html');
    if (req.method === 'GET' && req.url === '/api/state') return send(200, view());
    const action = req.method === 'POST' && Object.hasOwn(actions, req.url) ? actions[req.url] : null;
    if (!action) return send(404, { error: '不存在' });
    if (req.headers.origin !== `http://${host}`) return send(403, { error: '拒绝访问' });
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 200_000) return send(413, { error: '内容过大' });
      }
      let body;
      try { body = raw ? JSON.parse(raw) : {}; } catch { throw new L.InputError('请求格式错误'); }
      await action(body);
      send(200, view());
    } catch (e) {
      if (!(e instanceof L.InputError)) console.error(e);
      send(e instanceof L.InputError ? 400 : 500, { error: e instanceof L.InputError ? e.message : '内部错误' });
    }
  });
  return { server, tick, runScan, store, assistant };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 4780;
  const app = createApp({ publishFn: (state) => upload(ROOT, state) });
  app.server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `端口 ${port} 已被占用，工具可能已经在运行：http://localhost:${port}` : e.message);
    process.exit(1);
  });
  app.server.listen(port, '127.0.0.1', () => {
    console.log(`有明网球看板：http://localhost:${port}`);
    app.tick();
    setInterval(app.tick, 30_000);
  });
}
