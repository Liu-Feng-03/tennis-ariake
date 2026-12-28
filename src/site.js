// 与都立公园预约网站页面打交道的公共部分。
import { chromium } from 'playwright';
import { COURTS } from './logic.js';

export const HOME = 'https://kouen.sports.metro.tokyo.lg.jp/web/index.jsp';
const HOST = new URL(HOME).host;

export async function openBrowser({ headless }) {
  const browser = await chromium.launch({ channel: 'chrome', headless });
  const context = await browser.newContext({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo', viewport: headless ? undefined : null });
  context.setDefaultTimeout(30_000);
  return { browser, context };
}

/** 后台查询只加载必要内容，减轻对方服务器负担 */
export const lighten = (context) => context.route('**/*', (route) => {
  const r = route.request();
  if (new URL(r.url()).host !== HOST || ['image', 'font', 'media'].includes(r.resourceType())) return route.abort();
  return route.fallback();
});

/** 在首页（登录前后都一样的表单）查某场地从某天起一周的空位 */
export async function searchWeek(page, courtId, date) {
  const court = COURTS[courtId];
  await page.fill('#daystart-home', date);
  await page.selectOption('#purpose-home', court.purpose);
  await page.waitForFunction((v) => [...document.querySelector('#bname-home').options].some((o) => o.value === v), court.park);
  await page.selectOption('#bname-home', court.park);
  await page.click('#btn-go');
  await waitWeek(page, date);
}

export const waitWeek = (page, date) =>
  page.waitForFunction((d) => document.querySelector('#week-info td[id]')?.id.startsWith(d + '_'), date.replaceAll('-', ''));

export async function nextWeek(page, date) {
  await page.click('#next-week');
  await waitWeek(page, date);
}

/** 读取当前显示的一周。count 为剩余面数，0 表示不可约 */
export const readWeek = (page) => page.evaluate(() =>
  [...document.querySelectorAll('#week-info tr')].flatMap((row) => {
    const hour = parseInt(row.cells[0]?.innerText.normalize('NFKC'), 10);
    return [...row.cells].filter((c) => /^\d{8}_\d+$/.test(c.id)).map((c) => {
      const d = c.id;
      const n = parseInt(c.querySelector('.calendar-availability')?.innerText.normalize('NFKC'), 10);
      return {
        cell: d, date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, hour,
        count: c.classList.contains('available') ? (n || 1) : 0,
        status: c.querySelector('img')?.alt ?? '',
      };
    });
  }));
