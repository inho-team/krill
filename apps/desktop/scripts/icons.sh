#!/bin/sh
# Makes the app icons (build/icon.icns, build/icon.png) and the menu bar icons (assets/trayTemplate*.png) from the design SVG.
# Requires rsvg-convert (brew install librsvg) and iconutil (included in macOS).
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
mkdir "$tmp/icon.iconset"
for s in 16 32 128 256 512; do
  rsvg-convert -w $s -h $s build/icon.svg -o "$tmp/icon.iconset/icon_${s}x${s}.png"
  rsvg-convert -w $((s * 2)) -h $((s * 2)) build/icon.svg -o "$tmp/icon.iconset/icon_${s}x${s}@2x.png"
done
iconutil -c icns "$tmp/icon.iconset" -o build/icon.icns
# The menu bar needs a macOS template image (black + transparent) so its color follows dark and light mode.
sed 's/#F07454/#000000/g; s/#FFF4E6/#000000/g' build/mark.svg > "$tmp/mark-black.svg"
rsvg-convert -h 16 "$tmp/mark-black.svg" -o assets/trayTemplate.png
rsvg-convert -h 32 "$tmp/mark-black.svg" -o assets/trayTemplate@2x.png
# Windows: installer icon (256 PNG, converted to ico by electron-builder) and taskbar tray icon (colored mark).
rsvg-convert -w 256 -h 256 build/icon.svg -o build/icon.png
rsvg-convert -h 32 build/mark.svg -o assets/tray.png
rm -rf "$tmp"
