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

# Tool shims for Xcode 27.x / macOS 26.5+ compatibility with Zig 0.15.2:
# 1. `xcrun`: Apple removed `arm64-macos` from libSystem.tbd in macOS 26.5+/Xcode 27.x
#    SDKs (keeping only `arm64e-macos`), breaking Zig 0.15.2's Mach-O linker for host
#    build tools. Forward `--sdk macosx --show-sdk-path` to an installed SDK that still
#    exports `arm64-macos` (e.g. CommandLineTools MacOSX15.4.sdk) while forwarding all
#    other invocations (`metal`, `metallib`, `iphoneos`, `xcodebuild`, etc.).
# 2. `libtool`: Zig 0.15.2 emits 4-byte-aligned BSD `.a` members which Xcode 27.2's
#    `libtool` silently drops ("64-bit mach-o not 8-byte aligned"). Running `ranlib` on
#    temporary copies of input `.a` archives re-aligns every member to 8 bytes cleanly.
SHIM_DIR="$(mktemp -d -t vibemux-ghostty-shims)"
cleanup_shims() {
  if [[ -n "$SHIM_DIR" && -d "$SHIM_DIR" ]]; then
    rm -rf "$SHIM_DIR"
  fi
}
trap cleanup_shims EXIT

sdk_has_arm64_macos() {
  local sdk_path="$1"
  local tbd="$sdk_path/usr/lib/libSystem.tbd"
  [[ -f "$tbd" ]] && head -n 12 "$tbd" | grep -q 'arm64-macos'
}

COMPAT_MACOS_SDK="${GHOSTTY_MACOS_SDK_OVERRIDE:-}"
if [[ -z "$COMPAT_MACOS_SDK" && "$ZIG_ARCH" == "aarch64" ]]; then
  ACTIVE_MACOS_SDK="$(/usr/bin/xcrun --sdk macosx --show-sdk-path 2>/dev/null || true)"
  if [[ -n "$ACTIVE_MACOS_SDK" ]] && ! sdk_has_arm64_macos "$ACTIVE_MACOS_SDK"; then
    for candidate in \
      /Library/Developer/CommandLineTools/SDKs/MacOSX15*.sdk \
      /Library/Developer/CommandLineTools/SDKs/MacOSX14*.sdk \
      /Applications/Xcode*.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX15*.sdk; do
      if [[ -d "$candidate" ]] && sdk_has_arm64_macos "$candidate"; then
        COMPAT_MACOS_SDK="$candidate"
        break
      fi
    done
  fi
fi

if [[ -n "$COMPAT_MACOS_SDK" ]]; then
  echo "==> Active macOS SDK lacks arm64-macos in libSystem.tbd; using compatible SDK for Zig 0.15.2: ${COMPAT_MACOS_SDK}"
  cat > "$SHIM_DIR/xcrun" <<SHIM
#!/usr/bin/env bash
if [[ "\$*" == *"--sdk macosx"* && "\$*" == *"--show-sdk-path"* ]]; then
  echo "${COMPAT_MACOS_SDK}"
  exit 0
fi
if [[ "\$*" == *"--sdk macosx"* && "\$*" == *"--show-sdk-version"* ]]; then
  /usr/libexec/PlistBuddy -c "Print :Version" "${COMPAT_MACOS_SDK}/SDKSettings.plist" 2>/dev/null || echo "15.4"
  exit 0
fi
exec /usr/bin/xcrun "\$@"
SHIM
  chmod +x "$SHIM_DIR/xcrun"
fi

cat > "$SHIM_DIR/libtool" <<'SHIM'
#!/usr/bin/env bash
set -euo pipefail
# Re-align Zig 0.15.2 static archive inputs to 8-byte Mach-O boundaries before Apple libtool.
TMP_DIR="$(mktemp -d -t vibemux-libtool-align)"
trap 'rm -rf "$TMP_DIR"' EXIT
ARGS=()
SKIP_NEXT=0
IDX=0
for arg in "$@"; do
  if [[ "$SKIP_NEXT" -eq 1 ]]; then
    ARGS+=("$arg")
    SKIP_NEXT=0
    continue
  fi
  if [[ "$arg" == "-o" ]]; then
    ARGS+=("$arg")
    SKIP_NEXT=1
    continue
  fi
  if [[ "$arg" == *.a && -f "$arg" ]]; then
    IDX=$((IDX + 1))
    COPY_PATH="$TMP_DIR/${IDX}-$(basename "$arg")"
    cp "$arg" "$COPY_PATH"
    chmod u+w "$COPY_PATH"
    /usr/bin/ranlib -no_warning_for_no_symbols "$COPY_PATH" >/dev/null 2>&1 || true
    ARGS+=("$COPY_PATH")
  else
    ARGS+=("$arg")
  fi
done
exec /usr/bin/libtool "${ARGS[@]}"
SHIM
chmod +x "$SHIM_DIR/libtool"

BUILD_PATH="$SHIM_DIR:$ZIG_EXTRACTED_DIR:$PATH"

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
  rm -rf macos/GhosttyKit.xcframework
  PATH="$BUILD_PATH" \
    "$ZIG_BIN" build \
    -Demit-xcframework=true \
    -Demit-macos-app=false \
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

echo "==> Verifying exported GhosttyKit C ABI symbols across all xcframework slices…"
SLICE_COUNT=0
while IFS= read -r archive; do
  SLICE_COUNT=$((SLICE_COUNT + 1))
  if ! (set +o pipefail; nm -g "$archive" 2>/dev/null | grep -q " _ghostty_init$"); then
    echo "ERROR: Missing _ghostty_init in ${archive} (archive alignment or link error)." >&2
    exit 1
  fi
done < <(find "$BUILT_XCFRAMEWORK" -type f -name '*.a' | sort)
if [[ "$SLICE_COUNT" -eq 0 ]]; then
  echo "ERROR: No static library slices found in ${BUILT_XCFRAMEWORK}." >&2
  exit 1
fi
echo "==> Verified ${SLICE_COUNT} slice(s) export GhosttyKit C ABI symbols cleanly."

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
