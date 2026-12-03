#!/usr/bin/env bash
set -euo pipefail

# Reproducible local Metal GPU GhosttyKit.xcframework builder for Vibemux Apple apps.
# - Installs Zig 0.15.2 into ~/.cache/vibemux/zig (never mutates global toolchains)
# - Shallow-clones Ghostty v1.3.1 into ~/.cache/vibemux/ghostty
# - Compiles GhosttyKit.xcframework into apps/apple/Frameworks/GhosttyKit.xcframework

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPLE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
FRAMEWORKS_DIR="$APPLE_DIR/Frameworks"
OUTPUT_XCFRAMEWORK="$FRAMEWORKS_DIR/GhosttyKit.xcframework"

ZIG_VERSION="0.15.2"
GHOSTTY_TAG="v1.3.1"
CACHE_ROOT="${VIBEMUX_CACHE_DIR:-$HOME/.cache/vibemux}"
ZIG_CACHE_DIR="$CACHE_ROOT/zig"
GHOSTTY_DIR="$CACHE_ROOT/ghostty"
XCFRAMEWORK_TARGET="${GHOSTTY_XCFRAMEWORK_TARGET:-universal}"

UNAME_ARCH="$(uname -m)"
case "$UNAME_ARCH" in
  arm64|aarch64)
    ZIG_ARCH="aarch64"
    ;;
  x86_64)
    ZIG_ARCH="x86_64"
    ;;
  *)
    echo "ERROR: Unsupported macOS architecture: $UNAME_ARCH" >&2
    exit 1
    ;;
esac

ZIG_EXTRACTED_DIR="$ZIG_CACHE_DIR/zig-${ZIG_ARCH}-macos-${ZIG_VERSION}"
ZIG_BIN="$ZIG_EXTRACTED_DIR/zig"
ZIG_TARBALL="zig-${ZIG_ARCH}-macos-${ZIG_VERSION}.tar.xz"
ZIG_URL="https://ziglang.org/download/${ZIG_VERSION}/${ZIG_TARBALL}"

mkdir -p "$ZIG_CACHE_DIR" "$FRAMEWORKS_DIR"

if [[ ! -x "$ZIG_BIN" ]]; then
  echo "==> Downloading Zig ${ZIG_VERSION} (${ZIG_ARCH}-macos) into ${ZIG_CACHE_DIR}…"
  TMP_ARCHIVE="$ZIG_CACHE_DIR/${ZIG_TARBALL}.tmp"
  curl -fsSL "$ZIG_URL" -o "$TMP_ARCHIVE"
  rm -rf "$ZIG_EXTRACTED_DIR"
  tar -xJf "$TMP_ARCHIVE" -C "$ZIG_CACHE_DIR"
  rm -f "$TMP_ARCHIVE"
fi

echo "==> Using Zig: $("$ZIG_BIN" version) ($ZIG_BIN)"

if [[ -d "$GHOSTTY_DIR/.git" ]]; then
  echo "==> Checking cached Ghostty repo at ${GHOSTTY_DIR}…"
  CURRENT_TAG="$(git -C "$GHOSTTY_DIR" describe --tags --exact-match 2>/dev/null || true)"
  if [[ "$CURRENT_TAG" != "$GHOSTTY_TAG" ]]; then
    echo "==> Updating Ghostty checkout to ${GHOSTTY_TAG}…"
    git -C "$GHOSTTY_DIR" fetch --depth 1 origin tag "$GHOSTTY_TAG"
    git -C "$GHOSTTY_DIR" checkout --force "tags/$GHOSTTY_TAG"
  fi
else
  echo "==> Shallow-cloning Ghostty ${GHOSTTY_TAG} into ${GHOSTTY_DIR}…"
  rm -rf "$GHOSTTY_DIR"
  git clone --depth 1 --branch "$GHOSTTY_TAG" https://github.com/ghostty-org/ghostty.git "$GHOSTTY_DIR"
fi

echo "==> Building GhosttyKit.xcframework (target=${XCFRAMEWORK_TARGET}, optimize=ReleaseFast)…"
(
  cd "$GHOSTTY_DIR"
  PATH="$ZIG_EXTRACTED_DIR:$PATH" \
    "$ZIG_BIN" build \
    -Demit-xcframework=true \
    "-Dxcframework-target=${XCFRAMEWORK_TARGET}" \
    -Doptimize=ReleaseFast
)

BUILT_XCFRAMEWORK="$GHOSTTY_DIR/macos/GhosttyKit.xcframework"
if [[ ! -d "$BUILT_XCFRAMEWORK" ]]; then
  BUILT_XCFRAMEWORK="$(find "$GHOSTTY_DIR" -maxdepth 4 -type d -name 'GhosttyKit.xcframework' | head -n 1 || true)"
fi

if [[ -z "$BUILT_XCFRAMEWORK" || ! -d "$BUILT_XCFRAMEWORK" ]]; then
  echo "ERROR: GhosttyKit.xcframework was not found after zig build." >&2
  exit 1
fi

echo "==> Installing GhosttyKit.xcframework to ${OUTPUT_XCFRAMEWORK}…"
rm -rf "$OUTPUT_XCFRAMEWORK"
cp -R "$BUILT_XCFRAMEWORK" "$OUTPUT_XCFRAMEWORK"

cat <<EOF

==> Success! GhosttyKit.xcframework is ready at:
    ${OUTPUT_XCFRAMEWORK}

Next steps to enable Metal GPU GhosttyKit inside Vibemux Apple apps:
  1. cd "${APPLE_DIR}"
  2. ruby scripts/generate-xcodeproj.rb
  3. ./scripts/build-app.sh release
  4. (Optional iOS) xcodebuild -project Vibemux.xcodeproj -scheme VibemuxIOS build

EOF
