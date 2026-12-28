// 通过 Mac 自带的「邮件」App 发送，用的是用户自己在系统里登录的账号；本工具不接触邮箱密码。
import { execFile } from 'node:child_process';

const SCRIPT = `on run a
with timeout of 50 seconds
tell application "Mail"
if (count of (accounts whose enabled is true)) is 0 then error "NO_ACCOUNT"
set m to make new outgoing message with properties {subject:(item 2 of a), content:(item 3 of a), visible:false}
tell m to make new to recipient at end of to recipients with properties {address:(item 1 of a)}
send m
end tell
end timeout
end run`;

export function explainMailError(text) {
  if (text.includes('NO_ACCOUNT')) return 'Mac 的「邮件」App 还没有登录邮箱，请先按上面第 1 步设置';
  if (text.includes('-1743')) return '没有权限使用「邮件」App，请到 系统设置 → 隐私与安全性 → 自动化 里允许';
  return '邮件没发出去，请打开「邮件」App 看看能不能正常收发';
}

/** 收件人、标题、正文都作为参数传入，不拼进脚本 */
export const sendMail = (to, subject, body) => new Promise((resolve, reject) => {
  execFile('osascript', ['-e', SCRIPT, to, subject, body], { timeout: 60_000 }, (e, _out, err) =>
    (e ? reject(new Error(explainMailError(String(err)))) : resolve()));
});
