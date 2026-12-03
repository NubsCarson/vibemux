// Native iOS 26 Liquid Glass Companion App entry point.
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
                .preferredColorScheme(store.appAppearance.colorScheme)
                .onOpenURL { url in
                    let raw = url.absoluteString
                    guard raw.contains("#pair=") || url.scheme?.lowercased() == "vibemux" else { return }
                    Task {
                        _ = await store.redeemPairingLink(raw, deviceLabel: "vibemux-ios")
                    }
                }
        }
    }
}
#endif
