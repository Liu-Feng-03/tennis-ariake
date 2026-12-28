#!/bin/bash
# 登录 Mac 时自动启动看板。用法：scripts/autostart.sh install | uninstall
set -euo pipefail
LABEL="${ARIAKE_LABEL:-local.tennis-ariake}"
PORT="${PORT:-4780}"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
case "${1:-}" in
  install)
    NODE="$(command -v node)"
    mkdir -p "$HOME/Library/LaunchAgents" "$ROOT/data"
    cat > "$PLIST" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$LABEL</string>
<key>ProgramArguments</key><array><string>$NODE</string><string>$ROOT/src/server.js</string></array>
<key>EnvironmentVariables</key><dict><key>PORT</key><string>$PORT</string></dict>
<key>WorkingDirectory</key><string>$ROOT</string>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>ThrottleInterval</key><integer>60</integer>
<key>StandardOutPath</key><string>$ROOT/data/server.log</string>
<key>StandardErrorPath</key><string>$ROOT/data/server.log</string>
</dict></plist>
P
    plutil -lint "$PLIST"
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    # 旧的还没完全停下时会失败，稍等再试
    for i in 1 2 3 4 5; do
      launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null && break
      [ "$i" -lt 5 ] || { echo "没能启动"; exit 1; }
      sleep 2
    done
    echo "已开启：http://localhost:$PORT" ;;
  uninstall)
    launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"
    echo "已关闭自动启动" ;;
  *) echo "用法：$0 install | uninstall"; exit 1 ;;
esac
