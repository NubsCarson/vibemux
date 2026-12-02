// Ready-to-drop iOS Companion App entry point.
// Import `VibemuxKit` in an Xcode iOS App target (iOS 18+) and include this file.
#if os(iOS)
import SwiftUI
import VibemuxKit

@main
public struct VibemuxIOSApp: App {
    @State private var store = VibemuxStore()

    public init() {}

    public var body: some Scene {
        WindowGroup {
            IOSRootView(store: store)
                .onOpenURL { url in
                    let raw = url.absoluteString
                    guard raw.contains("#pair=") else { return }
                    Task {
                        _ = await store.redeemPairingLink(raw, deviceLabel: "vibemux-ios")
                    }
                }
        }
    }
}
#endif
