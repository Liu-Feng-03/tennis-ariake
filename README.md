# 有明网球

在自己的 Mac 上运行的小工具：看有明テニスの森的空位，有合适的就提醒，并协助预约。

> 个人做的非官方工具，与东京都及公园没有关系。空位、费用和规则都以[官方网站](https://kouen.sports.metro.tokyo.lg.jp/web/index.jsp)为准。

## 安装

需要 Mac、[Google Chrome](https://www.google.com/chrome/)，预约还需要你自己的利用者登录。

1. 下载 [tennis-ariake-mac.zip](https://github.com/Liu-Feng-03/tennis-ariake/releases/latest/download/tennis-ariake-mac.zip)，双击解压。
2. 双击「安装.command」。Mac 第一次会提示无法验证（工具没有付费的苹果开发者签名）：点「完成」，再到 **系统设置 → 隐私与安全性**，往下拉，点 **「仍要打开」**。
3. 出现「装好了！」后，浏览器会自动打开看板。以后按 ⌘ 空格搜「有明网球」。

更新：下载新版再装一次，设置会保留。卸载：双击「卸载.command」。

## 能做什么

- **空位**：默认每天早中晚各查一次。周末全天、周一到周五 19:00～21:00 有空位就提醒。时间和条件可以在「设置」里改。
- **盯场**：只盯一种场地的一周，每 5 分钟查一次，限时 1～12 小时，一有空位马上提醒。
- **预约**：看清内容、点「同意并预约」后，在弹出的 Chrome 里自己登录。工具核对确认页与你同意的完全一致才提交；「我不是机器人」由你自己勾选。
- **提醒**：Mac 通知，或用 Mac「邮件」App 里你自己的账号发邮件（默认关闭）。
- **抽选**：先存志愿，到时提醒。程序会在 Chrome 里帮你选好场地、时间和第几件，停在确认页；最后的「申込み」和机器人验证由你自己操作。中签后的「確認」也一样（这一步还没在真实页面上验证过）。

Mac 睡眠或关机时不会查询，醒来后会补查。

## 使用时请注意

- 只用你自己的利用者登录，不要借用或替别人登记。
- 官网请大家避免过度的自动访问，所以全部查询最短间隔 30 分钟，请不要改小。
- 工具不读取、不保存账号密码。设置和记录只存在你的 Mac 上：`~/Library/Application Support/TennisAriake/data`。

## 给开发者

需要 Node 20+。

```bash
npm install
npm start        # http://localhost:4780
npm test         # 不访问真实网站
scripts/build.sh # 生成 dist/tennis-ariake-mac.zip
```

`scripts/autostart.sh install | uninstall` 设置登录时自动运行。

`node scripts/export.js` 把最近一次查到的空位和 `mobile/` 里的手机网页生成到 `dist/mobile`（只含空位，不含预约和设置）。加 `--upload` 会发布到 `gh-pages` 分支；看板每次查完也会自动发布。两者都要先有 `data/publish.json`（格式见 `src/upload.js`），没有就不会上传。

`scripts/sync.js` 是可选的：由外部程序把官网的预约、取消邮件交给工具核对，并返回日历里该增删的内容。工具自己不读邮箱。安装包不含这个自动核对，所以在官网取消后，「预约」页不会自动更新。
