// 低频空位查询：单页面、逐周、每步间隔，出错即停。
import { weekStarts, jstToday } from './logic.js';
import { HOME, lighten, nextWeek, openBrowser, readWeek, searchWeek } from './site.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function scan(courts, { pauseMs = 2500, today = jstToday(), weeks = weekStarts(today), prepare } = {}) {
  const { browser, context } = await openBrowser({ headless: true });
  try {
    await lighten(context);
    await prepare?.(context);
    const page = await context.newPage();
    const slots = [];
    for (const court of courts) {
      await page.goto(HOME);
      for (const [i, week] of weeks.entries()) {
        await sleep(pauseMs);
        if (i === 0) await searchWeek(page, court, week);
        else await nextWeek(page, week);
        const cells = await readWeek(page);
        if (!cells.length) throw new Error('页面上没有读到空位表');
        for (const { date, hour, count, status } of cells) slots.push({ court, date, hour, count, status });
      }
    }
    return slots;
  } finally {
    await browser.close();
  }
}
