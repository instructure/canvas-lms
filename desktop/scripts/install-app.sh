#!/usr/bin/env bash
# Builds OpenLMS.app as a native macOS Swift/WebKit app (~1 MB vs 252 MB Electron),
# bakes in this checkout's path, ad-hoc signs it, installs to ~/Applications, and
# (unless OPENLMS_NO_DOCK=1) pins it to the Dock.
#
#   desktop/scripts/install-app.sh
set -euo pipefail

DESKTOP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_DIR="$(cd "$DESKTOP_DIR/.." && pwd)"
APP_NAME="OpenLMS"
APP_BUNDLE="$DESKTOP_DIR/dist/${APP_NAME}.app"
CONTENTS="$APP_BUNDLE/Contents"

rm -rf "$DESKTOP_DIR/dist"
mkdir -p "$CONTENTS/MacOS" "$CONTENTS/Resources"

echo "[openlms] compiling native Swift/WebKit app..."
swiftc -O -swift-version 5 \
  -framework Cocoa \
  -framework WebKit \
  "$DESKTOP_DIR/Sources/ServiceStack.swift" \
  "$DESKTOP_DIR/Sources/SplashWindow.swift" \
  "$DESKTOP_DIR/Sources/MainWindow.swift" \
  "$DESKTOP_DIR/Sources/AppDelegate.swift" \
  "$DESKTOP_DIR/Sources/main.swift" \
  -o "$CONTENTS/MacOS/$APP_NAME"

cp "$DESKTOP_DIR/build/icon.icns" "$CONTENTS/Resources/icon.icns"

cat >"$CONTENTS/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>OpenLMS</string>
  <key>CFBundleExecutable</key>
  <string>OpenLMS</string>
  <key>CFBundleIconFile</key>
  <string>icon.icns</string>
  <key>CFBundleIdentifier</key>
  <string>dev.openlms.desktop</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>OpenLMS</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.2.0</string>
  <key>CFBundleVersion</key>
  <string>2</string>
  <key>LSApplicationCategoryType</key>
  <string>public.app-category.education</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
  <key>OpenLMSRepo</key>
  <string>${REPO_DIR}</string>
</dict>
</plist>
EOF

codesign --force --deep --sign - "$APP_BUNDLE"

APPS_DIR="$HOME/Applications"
mkdir -p "$APPS_DIR"
TARGET="$APPS_DIR/${APP_NAME}.app"
rm -rf "$TARGET"
ditto "$APP_BUNDLE" "$TARGET"
echo "[openlms] installed $TARGET ($(du -sh "$TARGET" | awk '{print $1}'))"

if [ "${OPENLMS_NO_DOCK:-0}" != "1" ]; then
  if ! defaults read com.apple.dock persistent-apps 2>/dev/null | grep -q "OpenLMS.app"; then
    ENCODED_URL="file://$(python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "$TARGET")/"
    defaults write com.apple.dock persistent-apps -array-add \
      "<dict><key>tile-data</key><dict><key>file-data</key><dict><key>_CFURLString</key><string>${ENCODED_URL}</string><key>_CFURLStringType</key><integer>15</integer></dict></dict></dict>"
    killall Dock
    echo "[openlms] pinned OpenLMS to the Dock"
  fi
fi
