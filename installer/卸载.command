#!/bin/bash
# 停止有明网球，并把它的文件移到废纸篓。
set -euo pipefail
DEST="${ARIAKE_HOME:-$HOME/Library/Application Support/TennisAriake}"
LABEL="${ARIAKE_LABEL:-local.tennis-ariake}"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
[ -d "$DEST" ] || { echo "没有找到安装的有明网球。"; exit 0; }
echo "将停止有明网球，并把程序、设置和预约记录移到废纸篓。官网上的预约不受影响。"
read -r -p "输入 y 继续，其他键取消：" A
[ "$A" = y ] || [ "$A" = Y ] || { echo "已取消，什么都没改。"; exit 0; }
if [ -f "$PLIST" ] && grep -qF "<string>$DEST/src/server.js</string>" "$PLIST"; then
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
fi
T="$HOME/.Trash/有明网球 $(date +%Y%m%d-%H%M%S)"
mkdir -p "$T"
mv "$DEST" "$T/"
[ ! -d "$HOME/Applications/有明网球.app" ] || mv "$HOME/Applications/有明网球.app" "$T/"
echo "已卸载。"
