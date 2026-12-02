#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
CONFIG="${1:-release}"

if [[ "$CONFIG" != "release" && "$CONFIG" != "debug" ]]; then
  echo "Usage: $0 [release|debug]" >&2
  exit 1
fi

echo "==> Building VibemuxMac ($CONFIG)…"
cd "$APPLE_DIR"
swift build -c "$CONFIG" --product VibemuxMac
BIN_DIR="$(swift build -c "$CONFIG" --show-bin-path)"
BIN_PATH="$BIN_DIR/VibemuxMac"

if [[ ! -x "$BIN_PATH" ]]; then
  echo "ERROR: Built executable not found at $BIN_PATH" >&2
  exit 1
fi

BUILD_DIR="$APPLE_DIR/build"
APP_BUNDLE="$BUILD_DIR/Vibemux.app"
CONTENTS_DIR="$APP_BUNDLE/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RESOURCES_DIR="$CONTENTS_DIR/Resources"

rm -rf "$APP_BUNDLE"
mkdir -p "$MACOS_DIR" "$RESOURCES_DIR"

cp "$BIN_PATH" "$MACOS_DIR/VibemuxMac"
chmod +x "$MACOS_DIR/VibemuxMac"

echo "==> Generating native macOS AppIcon.icns…"
ICONSET_DIR="$(mktemp -d)/AppIcon.iconset"
mkdir -p "$ICONSET_DIR"

swift - "$ICONSET_DIR" <<'SWIFT'
import AppKit
import CoreGraphics
import Foundation

let iconsetPath = CommandLine.arguments[1]
let sizes: [(name: String, px: Int)] = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]

func renderIcon(px: Int) -> Data? {
    let size = CGFloat(px)
    guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: px,
        pixelsHigh: px,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    ) else { return nil }

    NSGraphicsContext.saveGraphicsState()
    guard let ctx = NSGraphicsContext(bitmapImageRep: rep) else { return nil }
    NSGraphicsContext.current = ctx
    let cg = ctx.cgContext

    let inset = size * 0.08
    let rect = CGRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2)
    let cornerRadius = rect.width * 0.225
    let path = CGPath(roundedRect: rect, cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil)

    // Deep obsidian gradient backdrop
    cg.saveGState()
    cg.addPath(path)
    cg.clip()

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let colors = [
        CGColor(red: 0.11, green: 0.13, blue: 0.17, alpha: 1.0),
        CGColor(red: 0.045, green: 0.052, blue: 0.070, alpha: 1.0),
    ] as CFArray
    if let grad = CGGradient(colorsSpace: colorSpace, colors: colors, locations: [0.0, 1.0]) {
        cg.drawLinearGradient(
            grad,
            start: CGPoint(x: rect.midX, y: rect.maxY),
            end: CGPoint(x: rect.midX, y: rect.minY),
            options: []
        )
    }

    // Subtle radial emerald/blue studio glow
    let glowColors = [
        CGColor(red: 0.24, green: 0.78, blue: 0.56, alpha: 0.22),
        CGColor(red: 0.24, green: 0.78, blue: 0.56, alpha: 0.0),
    ] as CFArray
    if let radial = CGGradient(colorsSpace: colorSpace, colors: glowColors, locations: [0.0, 1.0]) {
        cg.drawRadialGradient(
            radial,
            startCenter: CGPoint(x: rect.minX + rect.width * 0.30, y: rect.maxY - rect.height * 0.28),
            startRadius: 0,
            endCenter: CGPoint(x: rect.minX + rect.width * 0.30, y: rect.maxY - rect.height * 0.28),
            endRadius: rect.width * 0.65,
            options: []
        )
    }
    cg.restoreGState()

    // Hairline rim border
    cg.addPath(path)
    cg.setStrokeColor(CGColor(red: 1.0, green: 1.0, blue: 1.0, alpha: 0.14))
    cg.setLineWidth(max(1.0, size * 0.012))
    cg.strokePath()

    // Terminal chevron ">" + cursor "_"
    cg.setLineCap(.round)
    cg.setLineJoin(.round)
    cg.setLineWidth(max(1.5, size * 0.068))
    cg.setStrokeColor(CGColor(red: 0.33, green: 0.87, blue: 0.64, alpha: 1.0))

    let cx = rect.minX + rect.width * 0.27
    let cy = rect.midY + rect.height * 0.02
    let armW = rect.width * 0.19
    let armH = rect.height * 0.16
    cg.move(to: CGPoint(x: cx, y: cy + armH))
    cg.addLine(to: CGPoint(x: cx + armW, y: cy))
    cg.addLine(to: CGPoint(x: cx, y: cy - armH))
    cg.strokePath()

    // Cursor underscore
    cg.setStrokeColor(CGColor(red: 0.88, green: 0.91, blue: 0.96, alpha: 0.92))
    let ux = rect.minX + rect.width * 0.54
    let uy = cy - armH
    cg.move(to: CGPoint(x: ux, y: uy))
    cg.addLine(to: CGPoint(x: ux + rect.width * 0.20, y: uy))
    cg.strokePath()

    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])
}

for item in sizes {
    if let data = renderIcon(px: item.px) {
        let outURL = URL(fileURLWithPath: iconsetPath).appendingPathComponent(item.name)
        try data.write(to: outURL)
    }
}
SWIFT

if iconutil -c icns "$ICONSET_DIR" -o "$RESOURCES_DIR/AppIcon.icns"; then
  echo "==> Built AppIcon.icns"
else
  echo "WARN: iconutil failed; continuing without custom .icns" >&2
fi
rm -rf "$(dirname "$ICONSET_DIR")"

echo "==> Writing Info.plist…"
cat > "$CONTENTS_DIR/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDevelopmentRegion</key>
    <string>en</string>
    <key>CFBundleDisplayName</key>
    <string>Vibemux</string>
    <key>CFBundleExecutable</key>
    <string>VibemuxMac</string>
    <key>CFBundleIconFile</key>
    <string>AppIcon</string>
    <key>CFBundleIdentifier</key>
    <string>dev.vibemux.mac</string>
    <key>CFBundleInfoDictionaryVersion</key>
    <string>6.0</string>
    <key>CFBundleName</key>
    <string>Vibemux</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>0.1.0</string>
    <key>CFBundleVersion</key>
    <string>1</string>
    <key>LSApplicationCategoryType</key>
    <string>public.app-category.developer-tools</string>
    <key>LSMinimumSystemVersion</key>
    <string>15.0</string>
    <key>LSUIElement</key>
    <false/>
    <key>NSHighResolutionCapable</key>
    <true/>
    <key>NSSupportsAutomaticGraphicsSwitching</key>
    <true/>
    <key>NSBonjourServices</key>
    <array>
        <string>_vibemux._tcp</string>
    </array>
    <key>NSLocalNetworkUsageDescription</key>
    <string>Vibemux connects to your local or Tailscale daemon to stream live agent sessions.</string>
    <key>NSMicrophoneUsageDescription</key>
    <string>Vibemux uses your microphone for local Bluebox Voice Mode transcription and hands-free agent control.</string>
    <key>NSAppTransportSecurity</key>
    <dict>
        <key>NSAllowsArbitraryLoads</key>
        <true/>
        <key>NSAllowsLocalNetworking</key>
        <true/>
    </dict>
    <key>CFBundleURLTypes</key>
    <array>
        <dict>
            <key>CFBundleURLName</key>
            <string>dev.vibemux.pair</string>
            <key>CFBundleURLSchemes</key>
            <array>
                <string>vibemux</string>
            </array>
        </dict>
    </array>
</dict>
</plist>
PLIST

echo "==> Ad-hoc codesigning Vibemux.app…"
codesign --force --deep --sign - "$APP_BUNDLE"
codesign --verify --verbose=2 "$APP_BUNDLE"

echo "==> Bundle ready: $APP_BUNDLE"
file "$MACOS_DIR/VibemuxMac"
