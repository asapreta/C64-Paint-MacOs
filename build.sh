#!/bin/bash
# Compila o C64 Paint.app — requer macOS 11+ e as Command Line Tools do Xcode
#   (instale com:  xcode-select --install)
# Uso:  ./build.sh            → app para a arquitetura do seu Mac
#       ./build.sh universal  → app universal (Apple Silicon + Intel)
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v swiftc >/dev/null 2>&1; then
  echo "swiftc não encontrado. Rode:  xcode-select --install" >&2; exit 1
fi

APP="build/C64 Paint.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

echo "→ Compilando…"
if [[ "${1:-}" == "universal" ]]; then
  swiftc -O -swift-version 5 -target arm64-apple-macos11  mac/main.swift -o build/C64Paint-arm64
  swiftc -O -swift-version 5 -target x86_64-apple-macos11 mac/main.swift -o build/C64Paint-x86_64
  lipo -create build/C64Paint-arm64 build/C64Paint-x86_64 -output "$APP/Contents/MacOS/C64Paint"
  rm build/C64Paint-arm64 build/C64Paint-x86_64
else
  swiftc -O -swift-version 5 mac/main.swift -o "$APP/Contents/MacOS/C64Paint"
fi

echo "→ Copiando recursos…"
cp mac/Info.plist "$APP/Contents/Info.plist"
cp -R web "$APP/Contents/Resources/web"
iconutil -c icns mac/AppIcon.iconset -o "$APP/Contents/Resources/AppIcon.icns"

echo "→ Assinando (ad-hoc)…"
codesign --force --deep --sign - "$APP" >/dev/null

echo "✓ Pronto: $APP"
echo "  Para instalar:  cp -R \"$APP\" /Applications/"
open -R "$APP" 2>/dev/null || true
