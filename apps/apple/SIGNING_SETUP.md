# Vibemux Apple Signing & Zero-QR iCloud Keychain Setup

One-page guide for signing **`VibemuxMac`** and **`VibemuxIOS`** (with `VibemuxLiveActivity`) under a single Apple Developer Team, deploying `VibemuxIOS` to your iPhone via Xcode or TestFlight, and enabling **zero-QR iCloud Keychain auto-pair**.

> **Security invariant:** Never commit `Config/Signing.xcconfig`, `.provisionprofile` files, or personal Apple Team IDs. `apps/apple/.gitignore` ignores `Config/Signing.xcconfig` and `*.local.xcconfig` by default.

---

## 1. Create `Config/Signing.xcconfig` (Gitignored)

Copy the checked-in template and drop in your 10-character Apple Developer `DEVELOPMENT_TEAM`:

```bash
cd apps/apple
cp Config/Signing.xcconfig.template Config/Signing.xcconfig
```

Find your Team ID in **Xcode → Settings → Accounts → Manage Certificates** or via CLI:

```bash
security find-identity -v -p codesigning
```

Edit `apps/apple/Config/Signing.xcconfig`:

```xcconfig
CODE_SIGN_STYLE = Automatic
DEVELOPMENT_TEAM = ABCDE12345
VIBEMUX_KEYCHAIN_ACCESS_GROUP = dev.vibemux.shared
VIBEMUX_BUNDLE_ID = com.yourname.vibemux.mac
VIBEMUX_IOS_BUNDLE_ID = com.yourname.vibemux.ios
VIBEMUX_MAC_ENTITLEMENTS = Config/VibemuxMacSharedKeychain.entitlements.template
VIBEMUX_IOS_ENTITLEMENTS = Config/VibemuxSharedKeychain.entitlements.template
```

**Why these entitlements matter:**
- `VibemuxMac` uses `Config/VibemuxMacSharedKeychain.entitlements.template` (preserves `com.apple.security.device.audio-input` + adds `$(AppIdentifierPrefix)$(VIBEMUX_KEYCHAIN_ACCESS_GROUP)`).
- `VibemuxIOS` uses `Config/VibemuxSharedKeychain.entitlements.template` (same shared keychain access group).
- `VibemuxLiveActivity` (`$(VIBEMUX_IOS_BUNDLE_ID).LiveActivity`) intentionally receives **no** shared keychain entitlement.
- Optional: if you want real Metal GPU Ghostty rendering in both builds, run `./scripts/build-ghosttykit.sh` first so `Frameworks/GhosttyKit.xcframework` is present (gitignored).

---

## 2. Build & Install `VibemuxIOS` on iPhone (Xcode or TestFlight)

### Option A — Direct Install via Xcode (USB or Wi-Fi)

1. Open `apps/apple/Vibemux.xcodeproj` in Xcode (or regenerate with your team/bundle IDs using `VIBEMUX_DEVELOPMENT_TEAM=ABCDE12345 VIBEMUX_BUNDLE_ID=com.yourname.vibemux.mac VIBEMUX_IOS_BUNDLE_ID=com.yourname.vibemux.ios ruby scripts/generate-xcodeproj.rb` — do not commit personal IDs back to `project.pbxproj`).
2. Select the **`VibemuxIOS`** scheme and your physical iPhone as the run destination.
3. In **Signing & Capabilities** (or via `-xcconfig Config/Signing.xcconfig`), confirm **Automatically manage signing** uses your `DEVELOPMENT_TEAM` for both `VibemuxIOS` and `VibemuxLiveActivity`.
4. Press **⌘R** (Run) to build and install `Vibemux.app` + embedded `VibemuxLiveActivity.appex` onto your iPhone.

CLI build equivalent:

```bash
cd apps/apple
xcodebuild -project Vibemux.xcodeproj \
  -scheme VibemuxIOS \
  -configuration Release \
  -xcconfig Config/Signing.xcconfig \
  -destination 'generic/platform=iOS' \
  -skipPackagePluginValidation \
  -allowProvisioningUpdates \
  build
```

### Option B — TestFlight Archive & Upload

1. Archive `VibemuxIOS` with your signed config:

```bash
cd apps/apple
xcodebuild archive \
  -project Vibemux.xcodeproj \
  -scheme VibemuxIOS \
  -configuration Release \
  -xcconfig Config/Signing.xcconfig \
  -destination 'generic/platform=iOS' \
  -archivePath build/VibemuxIOS.xcarchive \
  -skipPackagePluginValidation \
  -allowProvisioningUpdates
```

2. Open `apps/apple/build/VibemuxIOS.xcarchive` in **Xcode → Window → Organizer**, click **Distribute App → TestFlight & App Store**, and upload.
3. Install from the **TestFlight** app on your iPhone (also enables background APNs/Lock Screen notifications & Dynamic Island Live Activities with zero 7-day re-sign expiry).

---

## 3. Enable Zero-QR iCloud Keychain Auto-Pair with `VibemuxMac`

Both `VibemuxMac` and `VibemuxIOS` must be non-ad-hoc signed with the **same `DEVELOPMENT_TEAM`** and **same `VIBEMUX_KEYCHAIN_ACCESS_GROUP`** (`<TEAM_ID>.<group>`). `CloudPairingSigningProbe` automatically verifies this at runtime.

1. **Build & install `VibemuxMac` with the same `Signing.xcconfig`:**

```bash
cd apps/apple
xcodebuild -project Vibemux.xcodeproj \
  -scheme VibemuxMac \
  -configuration Release \
  -xcconfig Config/Signing.xcconfig \
  -derivedDataPath build/XcodeRelease \
  -skipPackagePluginValidation \
  -allowProvisioningUpdates \
  build

rm -rf ~/Applications/Vibemux.app
cp -R build/XcodeRelease/Build/Products/Release/Vibemux.app ~/Applications/Vibemux.app
```

*(Alternatively, `scripts/build-app.sh release` supports `VIBEMUX_DEVELOPMENT_TEAM` + `VIBEMUX_MAC_PROVISIONING_PROFILE=/path/to/mac.provisionprofile`.)*

2. **Verify signature & shared keychain entitlement:**

```bash
codesign --verify --deep --strict ~/Applications/Vibemux.app
codesign -d --entitlements :- ~/Applications/Vibemux.app | grep -A2 keychain-access-groups
```

3. **Turn on iCloud Keychain on both devices:**
   - **macOS:** System Settings → Apple Account → iCloud → **Passwords & Keychain** → On.
   - **iPhone:** Settings → Apple Account → iCloud → **Passwords & Keychain** → On.

4. **Activate Same-Owner Bootstrap Pairing:**
   - Launch `~/Applications/Vibemux.app` → press **⌘P** (**Pair Mobile**) → confirm status shows **iCloud Keychain Ready** → enable **Same-Owner iCloud Bootstrap**.
   - Open **Vibemux** on your iPhone (over Tailscale or HTTPS LAN). It automatically detects the short-lived, revocable `vbm_boot_…` bootstrap record from iCloud Keychain (never LLM keys or host admin tokens) and displays a **6-digit verification code**.
   - Approve the matching 6-digit code in `VibemuxMac` (with least-privilege scopes such as `read`, `chat`, `glass:watch`). Your iPhone immediately receives its own device-local `vbm_dev_…` grant (`ThisDeviceOnly`) and connects — zero QR scan needed.

> **Fallback:** Unsigned, ad-hoc, or iOS Simulator builds cannot share cross-device iCloud Keychain groups (`CloudPairingCapability.unavailable`) and fall back cleanly to standard QR / `vibemux://` pairing.
