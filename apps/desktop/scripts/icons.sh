#!/bin/sh
# 시안 SVG로 앱 아이콘(build/icon.icns, build/icon.png)과 메뉴 막대 아이콘(assets/trayTemplate*.png)을 만든다.
# 필요: rsvg-convert(brew install librsvg), iconutil(macOS 기본).
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
mkdir "$tmp/icon.iconset"
for s in 16 32 128 256 512; do
  rsvg-convert -w $s -h $s build/icon.svg -o "$tmp/icon.iconset/icon_${s}x${s}.png"
  rsvg-convert -w $((s * 2)) -h $((s * 2)) build/icon.svg -o "$tmp/icon.iconset/icon_${s}x${s}@2x.png"
done
iconutil -c icns "$tmp/icon.iconset" -o build/icon.icns
# 메뉴 막대는 macOS template 이미지(검정 + 투명)여야 다크·라이트에 맞춰 색이 바뀐다.
sed 's/#F07454/#000000/g; s/#FFF4E6/#000000/g' build/mark.svg > "$tmp/mark-black.svg"
rsvg-convert -h 16 "$tmp/mark-black.svg" -o assets/trayTemplate.png
rsvg-convert -h 32 "$tmp/mark-black.svg" -o assets/trayTemplate@2x.png
# Windows: 설치본 아이콘(256 PNG, electron-builder가 ico로 바꾼다)과 작업 표시줄 트레이(색 있는 마크).
rsvg-convert -w 256 -h 256 build/icon.svg -o build/icon.png
rsvg-convert -h 32 build/mark.svg -o assets/tray.png
rm -rf "$tmp"
