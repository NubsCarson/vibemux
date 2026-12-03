import Foundation
import Observation
import SwiftUI
import WebKit
#if os(macOS)
import AppKit
#elseif os(iOS)
import UIKit
#endif

// MARK: - Live WKWebView Controller (macOS + iOS)

@MainActor
@Observable
public final class WebPreviewController {
    public weak var webView: WKWebView?
    public var canGoBack = false
    public var canGoForward = false
    public var isLoading = false
    public var currentURLString = ""
    public var pageTitle = ""
    public var loadError: String?
    public var isUsingTailscaleProxy = false

    public init() {}

    public func load(_ url: URL, isProxied: Bool = false) {
        loadError = nil
        isUsingTailscaleProxy = isProxied
        currentURLString = url.absoluteString
        webView?.load(URLRequest(url: url))
    }

    public func goBack() {
        webView?.goBack()
    }

    public func goForward() {
        webView?.goForward()
    }

    public func reloadOrStop() {
        guard let webView else { return }
        if webView.isLoading {
            webView.stopLoading()
        } else {
            loadError = nil
            webView.reload()
        }
    }

    public func syncNavigationState(from webView: WKWebView) {
        canGoBack = webView.canGoBack
        canGoForward = webView.canGoForward
        isLoading = webView.isLoading
        if let url = webView.url?.absoluteString, !url.isEmpty, url != "about:blank" {
            currentURLString = url
        }
        if let title = webView.title, !title.isEmpty {
            pageTitle = title
        }
    }

    /// Captures a live PNG snapshot of the embedded `WKWebView` viewport for 1-click Screenshot-to-Agent upload.
    public func capturePNGSnapshot() async throws -> Data? {
        guard let webView else { return nil }
        let config = WKSnapshotConfiguration()
        config.afterScreenUpdates = true
        let image = try await webView.takeSnapshot(configuration: config)
        #if os(macOS)
        guard let tiff = image.tiffRepresentation,
              let rep = NSBitmapImageRep(data: tiff)
        else { return nil }
        return rep.representation(using: .png, properties: [:])
        #elseif os(iOS)
        return image.pngData()
        #else
        return nil
        #endif
    }
}

// MARK: - Native Platform WKWebView Representable

#if os(macOS)
private struct NativeWebPreviewView: NSViewRepresentable {
    let controller: WebPreviewController
    let onBlockedScheme: (String) -> Void

    func makeCoordinator() -> WebPreviewNavigationCoordinator {
        WebPreviewNavigationCoordinator(controller: controller, onBlockedScheme: onBlockedScheme)
    }

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.setValue(false, forKey: "drawsBackground")
        controller.webView = webView
        return webView
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {
        if controller.webView !== nsView {
            controller.webView = nsView
        }
    }
}
#elseif os(iOS)
private struct NativeWebPreviewView: UIViewRepresentable {
    let controller: WebPreviewController
    let onBlockedScheme: (String) -> Void

    func makeCoordinator() -> WebPreviewNavigationCoordinator {
        WebPreviewNavigationCoordinator(controller: controller, onBlockedScheme: onBlockedScheme)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.isOpaque = false
        webView.backgroundColor = .clear
        controller.webView = webView
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        if controller.webView !== uiView {
            controller.webView = uiView
        }
    }
}
#endif

@MainActor
private final class WebPreviewNavigationCoordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
    private let controller: WebPreviewController
    private let onBlockedScheme: (String) -> Void

    init(controller: WebPreviewController, onBlockedScheme: @escaping (String) -> Void) {
        self.controller = controller
        self.onBlockedScheme = onBlockedScheme
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction
    ) async -> WKNavigationActionPolicy {
        guard let url = navigationAction.request.url else {
            return .cancel
        }
        let absolute = url.absoluteString
        if absolute == "about:blank" {
            return .allow
        }
        if WebPreviewURLValidator.validatedHTTPURL(absolute) != nil {
            return .allow
        }
        onBlockedScheme(url.scheme ?? absolute)
        return .cancel
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        controller.loadError = nil
        controller.syncNavigationState(from: webView)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        controller.syncNavigationState(from: webView)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        controller.syncNavigationState(from: webView)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleLoadError(error, webView: webView)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handleLoadError(error, webView: webView)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if navigationAction.targetFrame == nil,
           let url = navigationAction.request.url,
           WebPreviewURLValidator.validatedHTTPURL(url.absoluteString) != nil
        {
            webView.load(navigationAction.request)
        }
        return nil
    }

    private func handleLoadError(_ error: Error, webView: WKWebView) {
        let nsError = error as NSError
        // Ignore cancelled navigations (e.g. fast redirects or new URL tapped)
        if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled {
            controller.syncNavigationState(from: webView)
            return
        }
        if nsError.domain == "WebKitErrorDomain" && nsError.code == 102 {
            controller.syncNavigationState(from: webView)
            return
        }
        controller.loadError = error.localizedDescription
        controller.syncNavigationState(from: webView)
    }
}

// MARK: - Live Web Preview & noVNC Screen Pane

public struct WebPreviewPaneView: View {
    @Bindable var store: VibemuxStore
    public let isSheet: Bool
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openURL) private var openURL
    @Environment(\.dismiss) private var dismiss

    @State private var controller = WebPreviewController()
    @State private var urlDraft = ""
    @State private var validationError: String?
    @State private var activeLoadedURL: URL?

    public init(store: VibemuxStore, isSheet: Bool = false) {
        self.store = store
        self.isSheet = isSheet
    }

    private var detectedURLs: [PreviewUrlEntry] {
        store.previewUrls(for: store.selectedSessionId)
    }

    private var canCaptureScreenshot: Bool {
        activeLoadedURL != nil && store.selectedSessionId != nil && !store.isCapturingPreviewScreenshot
    }

    public var body: some View {
        VStack(spacing: 0) {
            chromeHeader

            if !detectedURLs.isEmpty {
                detectedURLChipsStrip
                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            }

            if let errorMessage = validationError ?? controller.loadError {
                errorNoticeBar(errorMessage)
            }

            ZStack {
                NativeWebPreviewView(controller: controller) { blocked in
                    validationError = "Blocked non-HTTP scheme (\(blocked)). Only http:// and https:// are allowed."
                }
                .opacity(activeLoadedURL == nil ? 0.001 : 1.0)

                if activeLoadedURL == nil {
                    calmEmptyState
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(VibemuxTheme.terminalSurface(for: colorScheme))
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        .onAppear {
            if urlDraft.isEmpty, !store.webPreviewURL.isEmpty {
                urlDraft = store.webPreviewURL
            }
            Task {
                await store.refreshPreviewUrls(sessionId: store.selectedSessionId, silent: true)
                if !store.webPreviewURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    await navigateToManualInput(store.webPreviewURL)
                } else if let first = detectedURLs.first {
                    await navigateToEntry(first)
                }
            }
        }
        .onChange(of: store.webPreviewLoadNonce) { _, _ in
            let nextRaw = store.webPreviewURL.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !nextRaw.isEmpty else { return }
            urlDraft = nextRaw
            Task {
                await navigateToManualInput(nextRaw)
            }
        }
        .onChange(of: store.selectedSessionId) { _, nextSessionId in
            guard let nextSessionId else { return }
            Task {
                await store.refreshPreviewUrls(sessionId: nextSessionId, silent: true)
            }
        }
        .onChange(of: controller.currentURLString) { _, latest in
            guard !latest.isEmpty, latest != "about:blank" else { return }
            // Keep clean display URL when proxied through /preview/:port/ so user sees a readable address
            if !controller.isUsingTailscaleProxy {
                urlDraft = latest
            }
        }
    }

    // MARK: - Top Navigation & Action Chrome

    private var chromeHeader: some View {
        VStack(spacing: 8) {
            HStack(spacing: 6) {
                if let customTitle = store.webPreviewTitle, !customTitle.isEmpty {
                    HStack(spacing: 5) {
                        Image(systemName: "display")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.cyan)
                        Text(customTitle)
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3.5)
                    .background(VibemuxTheme.cyan.opacity(0.14), in: Capsule())
                    .fixedSize()
                }

                // Back / Forward / Reload
                HStack(spacing: 2) {
                    chromeIconButton(
                        symbol: "chevron.left",
                        help: "Back",
                        disabled: !controller.canGoBack
                    ) {
                        controller.goBack()
                    }
                    chromeIconButton(
                        symbol: "chevron.right",
                        help: "Forward",
                        disabled: !controller.canGoForward
                    ) {
                        controller.goForward()
                    }
                    chromeIconButton(
                        symbol: controller.isLoading ? "xmark" : "arrow.clockwise",
                        help: controller.isLoading ? "Stop Loading" : "Reload",
                        disabled: activeLoadedURL == nil
                    ) {
                        controller.reloadOrStop()
                    }
                }

                // Sleek Smoked Liquid Glass URL Field
                HStack(spacing: 6) {
                    if controller.isLoading {
                        ProgressView()
                            .controlSize(.mini)
                    } else {
                        Image(systemName: controller.isUsingTailscaleProxy ? "lock.shield" : "globe")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(controller.isUsingTailscaleProxy ? VibemuxTheme.emerald : .secondary)
                    }

                    TextField("http://localhost:5173 or https://…", text: $urlDraft)
                        .textFieldStyle(.plain)
                        .font(.system(size: 12, design: .monospaced))
                        .lineLimit(1)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                        .submitLabel(.go)
                        #endif
                        .onSubmit {
                            Task { await navigateToManualInput(urlDraft) }
                        }

                    if !urlDraft.isEmpty {
                        Button {
                            urlDraft = ""
                            validationError = nil
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .font(.system(size: 11))
                                .foregroundStyle(.tertiary)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 10)
                .frame(height: 28)
                .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: false)

                // 1-Click Screenshot → Agent
                Button {
                    PlatformHaptics.lightImpact()
                    Task { await captureAndAttachScreenshot() }
                } label: {
                    HStack(spacing: 5) {
                        if store.isCapturingPreviewScreenshot {
                            ProgressView()
                                .controlSize(.mini)
                        } else {
                            Image(systemName: "camera.viewfinder")
                                .font(.system(size: 11.5, weight: .medium))
                        }
                        Text(isSheet ? "Send Shot" : "Screenshot → Agent")
                            .font(.system(size: 11, weight: .medium))
                            .lineLimit(1)
                    }
                    .foregroundStyle(canCaptureScreenshot ? VibemuxTheme.primaryInk(for: colorScheme) : VibemuxTheme.tertiaryInk(for: colorScheme))
                    .padding(.horizontal, 10)
                    .frame(height: 28)
                    .background(
                        canCaptureScreenshot
                            ? VibemuxTheme.hoverSurface(for: colorScheme)
                            : VibemuxTheme.subtleFill(for: colorScheme),
                        in: Capsule()
                    )
                    .overlay(
                        Capsule()
                            .strokeBorder(
                                canCaptureScreenshot
                                    ? AnyShapeStyle(VibemuxTheme.specularBorder(for: colorScheme))
                                    : AnyShapeStyle(VibemuxTheme.hairline(for: colorScheme)),
                                lineWidth: 0.75
                            )
                    )
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .focusEffectDisabled()
                .disabled(!canCaptureScreenshot)
                .fixedSize()
                .help("Capture live preview screenshot and attach directly above the active agent composer")

                // Open Externally
                chromeIconButton(
                    symbol: "arrow.up.right.square",
                    help: "Open in Default Browser",
                    disabled: activeLoadedURL == nil
                ) {
                    if let target = activeLoadedURL {
                        openURL(target)
                    }
                }

                // Close Pane / Dismiss Sheet
                chromeIconButton(
                    symbol: "xmark",
                    help: isSheet ? "Done" : "Close Live Preview (⌘B)",
                    disabled: false
                ) {
                    if isSheet {
                        dismiss()
                    }
                    store.closeWebPreview()
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.75))
        .overlay(alignment: .bottom) {
            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
        }
    }

    private func chromeIconButton(
        symbol: String,
        help: String,
        disabled: Bool,
        action: @escaping () -> Void
    ) -> some View {
        Button {
            PlatformHaptics.lightImpact()
            action()
        } label: {
            Image(systemName: symbol)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(disabled ? Color.secondary.opacity(0.35) : Color.secondary)
                .frame(width: 26, height: 26)
                .background(VibemuxTheme.subtleFill(for: colorScheme).opacity(0.65), in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .help(help)
    }

    // MARK: - Auto-Detected Dev-Server URL Chips

    private var detectedURLChipsStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                HStack(spacing: 4) {
                    Image(systemName: "bolt.horizontal.circle")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.cyan)
                    Text("Detected")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(.secondary)
                }
                .padding(.trailing, 2)

                ForEach(detectedURLs) { entry in
                    let isSelected = urlDraft == entry.url
                    let willProxy = store.isRemoteDaemonClient && entry.isLoopback && entry.proxyPath != nil

                    Button {
                        PlatformHaptics.lightImpact()
                        Task { await navigateToEntry(entry) }
                    } label: {
                        HStack(spacing: 5) {
                            Circle()
                                .fill(entry.isLoopback ? VibemuxTheme.emerald : VibemuxTheme.slate)
                                .frame(width: 5.5, height: 5.5)

                            Text(entry.label)
                                .font(.system(size: 10.5, weight: isSelected ? .semibold : .medium, design: .monospaced))
                                .foregroundStyle(isSelected ? VibemuxTheme.primaryInk(for: colorScheme) : VibemuxTheme.secondaryInk(for: colorScheme))
                                .lineLimit(1)

                            if willProxy {
                                Text("Proxy")
                                    .font(.system(size: 9, weight: .medium, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    .padding(.horizontal, 4.5)
                                    .padding(.vertical, 1)
                                    .background(Color.primary.opacity(0.08), in: Capsule())
                            }
                        }
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .background(
                            Capsule(style: .continuous)
                                .fill(
                                    isSelected
                                        ? VibemuxTheme.hoverSurface(for: colorScheme)
                                        : VibemuxTheme.subtleFill(for: colorScheme)
                                )
                        )
                        .overlay(
                            Capsule(style: .continuous)
                                .strokeBorder(
                                    isSelected
                                        ? (colorScheme == .dark ? Color.white.opacity(0.22) : Color.black.opacity(0.18))
                                        : VibemuxTheme.hairline(for: colorScheme),
                                    lineWidth: 0.75
                                )
                        )
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .fixedSize()
                }

                Button {
                    PlatformHaptics.lightImpact()
                    Task { await store.refreshPreviewUrls(sessionId: store.selectedSessionId, silent: false) }
                } label: {
                    if store.isLoadingPreviewUrls {
                        ProgressView().controlSize(.mini)
                    } else {
                        Image(systemName: "arrow.clockwise")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(.secondary)
                    }
                }
                .buttonStyle(.plain)
                .frame(width: 22, height: 22)
                .help("Rescan session output for dev-server URLs")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
        }
        .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.42))
    }

    private func errorNoticeBar(_ message: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 11))
                .foregroundStyle(VibemuxTheme.amber)
            Text(message)
                .font(.system(size: 11.5))
                .foregroundStyle(.primary.opacity(0.9))
                .lineLimit(2)
            Spacer(minLength: 4)
            Button {
                validationError = nil
                controller.loadError = nil
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 9.5, weight: .bold))
                    .foregroundStyle(.secondary)
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(VibemuxTheme.amber.opacity(colorScheme == .dark ? 0.14 : 0.12))
    }

    // MARK: - Calm Liquid Glass Empty State

    private var calmEmptyState: some View {
        VStack(spacing: 14) {
            Image(systemName: "globe")
                .font(.system(size: 26, weight: .light))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .frame(width: 54, height: 54)
                .vibemuxGlassCircle(interactive: false)

            VStack(spacing: 5) {
                Text("Live Web Preview")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Text(
                    store.isRemoteDaemonClient
                        ? "Preview Mac localhost dev servers over Tailscale or open any http(s):// URL."
                        : "Auto-detected localhost dev servers appear above, or enter any http(s):// URL."
                )
                .font(.system(size: 12))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .multilineTextAlignment(.center)
                .frame(maxWidth: 300)
            }

            if !detectedURLs.isEmpty {
                VStack(spacing: 6) {
                    ForEach(detectedURLs.prefix(4)) { entry in
                        Button {
                            PlatformHaptics.lightImpact()
                            Task { await navigateToEntry(entry) }
                        } label: {
                            HStack(spacing: 6) {
                                Circle()
                                    .fill(entry.isLoopback ? VibemuxTheme.emerald : VibemuxTheme.slate)
                                    .frame(width: 6, height: 6)
                                Text(entry.label)
                                    .font(.system(size: 12, weight: .medium, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: true)
                        }
                        .buttonStyle(.plain)
                    }
                }
            } else {
                Button {
                    PlatformHaptics.lightImpact()
                    Task { await store.refreshPreviewUrls(sessionId: store.selectedSessionId, silent: false) }
                } label: {
                    Label("Scan Session for Dev Servers", systemImage: "arrow.clockwise")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 7)
                        .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: true)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(24)
    }

    // MARK: - Navigation & Screenshot Actions

    private func navigateToEntry(_ entry: PreviewUrlEntry) async {
        validationError = nil
        store.webPreviewTitle = nil
        urlDraft = entry.url
        store.webPreviewURL = entry.url

        guard let resolved = await store.resolvePreviewLoadURL(for: entry) else {
            validationError = "Invalid URL. Only http:// and https:// URLs are allowed."
            return
        }
        let proxied = store.isRemoteDaemonClient && entry.isLoopback && entry.proxyPath != nil
        activeLoadedURL = resolved
        controller.load(resolved, isProxied: proxied)
    }

    private func navigateToManualInput(_ raw: String) async {
        validationError = nil
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }

        guard let normalized = WebPreviewURLValidator.normalizedInputHTTPURL(trimmed) else {
            validationError = "Only http:// and https:// URLs are supported in Live Preview."
            return
        }

        // Match against any auto-detected entry first so proxyPath is honored cleanly
        if let matched = detectedURLs.first(where: {
            $0.url.caseInsensitiveCompare(normalized.absoluteString) == .orderedSame
                || $0.url.trimmingCharacters(in: CharacterSet(charactersIn: "/")).caseInsensitiveCompare(
                    normalized.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                ) == .orderedSame
        }) {
            await navigateToEntry(matched)
            return
        }

        guard let resolved = await store.resolvePreviewLoadURL(forManualInput: trimmed) else {
            validationError = "Only http:// and https:// URLs are supported in Live Preview."
            return
        }
        let proxied = resolved.path.hasPrefix("/preview/") && store.isRemoteDaemonClient
        urlDraft = normalized.absoluteString
        store.webPreviewURL = normalized.absoluteString
        activeLoadedURL = resolved
        controller.load(resolved, isProxied: proxied)
    }

    private func captureAndAttachScreenshot() async {
        guard canCaptureScreenshot else { return }
        store.isCapturingPreviewScreenshot = true
        defer { store.isCapturingPreviewScreenshot = false }
        do {
            guard let pngData = try await controller.capturePNGSnapshot(), !pngData.isEmpty else {
                store.showBanner(.error, "Could not capture preview screenshot.")
                return
            }
            let uploaded = await store.uploadPreviewScreenshot(pngData, sessionId: store.selectedSessionId)
            if uploaded != nil {
                PlatformHaptics.success()
                if isSheet {
                    dismiss()
                    store.closeWebPreview()
                }
            }
        } catch {
            store.showBanner(.error, "Screenshot failed: \(error.localizedDescription)")
        }
    }
}
