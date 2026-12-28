#!/bin/bash
# 有明网球 安装 / 更新。双击运行。只写入当前用户的文件夹，不需要管理员密码。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="${ARIAKE_HOME:-$HOME/Library/Application Support/TennisAriake}"
export ARIAKE_LABEL="${ARIAKE_LABEL:-local.tennis-ariake}" PORT="${PORT:-4780}"
PLIST="$HOME/Library/LaunchAgents/$ARIAKE_LABEL.plist"
URL="http://localhost:$PORT"
NODE_V=v24.24.0
TMP=""
say() { printf '\n%s\n' "$*"; }
die() { printf '\n没有装好：%s\n' "$*"; exit 1; }
trap '[ -z "$TMP" ] || rm -rf "$TMP"' EXIT
trap 'printf "\n没有装好：安装中途出错（第 %s 行）。请把这个窗口截图发给给你工具的人。\n" "$LINENO"' ERR

[ "$(uname -s)" = Darwin ] || die "只支持 Mac。"
[ "$(id -u)" != 0 ] || die "请不要用 sudo 运行，直接双击就行。"
[ -f "$HERE/app/src/server.js" ] || die "请先把 zip 完整解压，再从解压后的文件夹里双击安装。"
[ -d "/Applications/Google Chrome.app" ] || [ -d "$HOME/Applications/Google Chrome.app" ] || die "需要先安装 Google Chrome：https://www.google.com/chrome/"
if [ -f "$PLIST" ]; then
  grep -qF "<string>$DEST/src/server.js</string>" "$PLIST" || die "这台 Mac 上已经有另一份有明网球在自动运行，为了不影响它，没有继续安装。"
elif lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  die "端口 $PORT 正被别的程序使用。"
fi

case "$(uname -m)" in
  arm64) ARCH=arm64; SUM=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14 ;;
  x86_64) ARCH=x64; SUM=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272 ;;
  *) die "不支持这种处理器。" ;;
esac

mkdir -p "$DEST/data"
if [ "$("$DEST/runtime/bin/node" --version 2>/dev/null || true)" != "$NODE_V" ]; then
  say "1/3 下载运行环境（约 50 MB，来自 nodejs.org）…"
  TMP="$(mktemp -d)"
  curl -fL --retry 3 --progress-bar "https://nodejs.org/dist/$NODE_V/node-$NODE_V-darwin-$ARCH.tar.gz" -o "$TMP/node.tar.gz" || die "下载失败，请检查网络后再试一次。"
  echo "$SUM  $TMP/node.tar.gz" | shasum -a 256 -c - >/dev/null || die "下载的文件校验不对，已停止。请再试一次。"
  tar -xzf "$TMP/node.tar.gz" -C "$TMP"
  mkdir -p "$DEST/runtime/bin"
  mv -f "$TMP/node-$NODE_V-darwin-$ARCH/bin/node" "$DEST/runtime/bin/node"
  cp "$TMP/node-$NODE_V-darwin-$ARCH/LICENSE" "$DEST/runtime/LICENSE"
else
  say "1/3 运行环境已经有了"
fi

say "2/3 复制程序（更新时会保留你的设置和预约记录）…"
launchctl bootout "gui/$(id -u)/$ARIAKE_LABEL" 2>/dev/null || true
for d in src public scripts node_modules; do rm -rf "${DEST:?}/$d"; cp -R "$HERE/app/$d" "$DEST/$d"; done
cp "$HERE/app/package.json" "$HERE/app/README.md" "$DEST/"
cp "$HERE/卸载.command" "$DEST/"
if [ ! -f "$DEST/data/state.json" ]; then
  # 每个人错开几分钟，避免大家同时访问官网
  M="$(printf '%02d' $((RANDOM % 29 + 1)))"
  printf '{"config":{"auto":true,"everyMin":0,"times":["08:%s","13:%s","20:%s"],"courts":["A","B","C"],"weekdayHours":[19],"weekendHours":[7,9,11,13,15,17,19]}}' "$M" "$M" "$M" > "$DEST/data/state.json"
fi

say "3/3 启动…"
PATH="$DEST/runtime/bin:$PATH" /bin/bash "$DEST/scripts/autostart.sh" install >/dev/null
OK=""
for _ in $(seq 30); do curl -fs "$URL/api/state" >/dev/null 2>&1 && { OK=1; break; }; sleep 1; done
[ -n "$OK" ] || die "程序没有启动。记录在：$DEST/data/server.log"
mkdir -p "$HOME/Applications"
rm -rf "$HOME/Applications/有明网球.app"
osacompile -o "$HOME/Applications/有明网球.app" -e "open location \"$URL\"" 2>/dev/null

say "装好了！以后登录 Mac 会自动运行。"
echo "打开方法：按 ⌘ 空格，搜「有明网球」；或在浏览器打开 $URL"
[ -n "${ARIAKE_NO_OPEN:-}" ] || open "$URL"
