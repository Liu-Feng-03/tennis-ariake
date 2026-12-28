// 供定时任务使用，结果是还要对日历做的事（JSON）。
//   node scripts/sync.js mails < mails.json          [{sender,subject,date,text}]
//   node scripts/sync.js calendar <编号> <日期> <小时> <日程编号|deleted>
const base = `http://localhost:${process.env.PORT || 4780}`;
const [cmd, no, date, hour, id] = process.argv.slice(2);
let url, body;
if (cmd === 'mails') {
  let raw = ''; for await (const c of process.stdin) raw += c;
  url = '/api/mails'; body = { mails: JSON.parse(raw) };
} else if (cmd === 'calendar' && id) {
  url = '/api/calendar'; body = { no, date, hour: Number(hour), eventId: id === 'deleted' ? null : id };
} else { console.error('用法见文件开头'); process.exit(2); }
const r = await fetch(base + url, { method: 'POST', headers: { origin: base }, body: JSON.stringify(body) });
const j = await r.json();
if (!r.ok) { console.error('失败：' + j.error); process.exit(1); }
console.log(JSON.stringify({ calendarTodo: j.calendarTodo }, null, 1));
