// Native iOS 26 Liquid Glass Companion App entry point.
#if os(iOS)
import SwiftUI
import UIKit
import VibemuxKit

@MainActor
public final class VibemuxIOSAppDelegate: NSObject, UIApplicationDelegate {
    public func application(
        _ application: UIApplication,
        willFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        VibemuxNotificationManager.shared.configureAndRequestAuthorizationIfNeeded()
        return true
    }

    public func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        VibemuxNotificationManager.shared.configureAndRequestAuthorizationIfNeeded()
        return true
    }
}

@main
public struct VibemuxIOSApp: App {
    @UIApplicationDelegateAdaptor(VibemuxIOSAppDelegate.self) private var appDelegate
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
