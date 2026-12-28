#!/bin/bash
# 生成给别人用的安装包 dist/tennis-ariake-mac.zip。只复制下面列出的文件，data/ 和 .env 不会进去。
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="$PWD/dist"; S="$(mktemp -d)"; trap 'rm -rf "$S"' EXIT
P="$S/有明网球"; mkdir -p "$P/app/scripts" "$OUT"
cp -R src public package.json package-lock.json README.md "$P/app/"
cp scripts/autostart.sh scripts/sync.js "$P/app/scripts/"
cp installer/* "$P/"; chmod +x "$P"/*.command "$P/app/scripts/autostart.sh"
(cd "$P/app" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --silent)
find "$P" -name .DS_Store -delete
# 有个人信息就停止
if find "$P" \( -name '.env*' -o -name state.json -o -name '*.log' \) | grep . ; then echo "包里有不该公开的文件"; exit 1; fi
if grep -rlIE "/Users/[a-z]|$(id -un)|[0-9]{8,10}:AA[A-Za-z0-9_-]{30,}|[A-Za-z0-9._-]+@gmail\.com" "$P" --exclude-dir=node_modules; then echo "上面的文件里有个人信息或密钥"; exit 1; fi
rm -f "$OUT/tennis-ariake-mac.zip"
ditto -c -k --norsrc --keepParent "$P" "$OUT/tennis-ariake-mac.zip"
ls -lh "$OUT/tennis-ariake-mac.zip" | awk '{print $5, $9}'
