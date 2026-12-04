import Foundation
import Observation
import SwiftUI
import WebKit
#if os(macOS)
import AppKit
#elseif os(iOS)
import UIKit
#endif

// MARK: - Isolated Per-Account Auth WebView Controller

@MainActor
@Observable
public final class IsolatedAuthWebController {
    public weak var webView: WKWebView?
    public var canGoBack = false
    public var canGoForward = false
    public var isLoading = false
    public var currentURLString = ""
    public var pageTitle = ""
    public var loadError: String?
    public var blockedNavigationNotice: String?
    public var allowedHosts: Set<String>?

    private var pendingURL: URL?

    public init(allowedHosts: Set<String>? = nil) {
        self.allowedHosts = allowedHosts
    }

    public func load(_ url: URL) {
        loadError = nil
        blockedNavigationNotice = nil
        currentURLString = url.absoluteString
        pendingURL = url
        if let webView {
            pendingURL = nil
            webView.load(URLRequest(url: url))
        }
    }

    public func attach(_ webView: WKWebView, fallbackInitialURL: URL?) {
        self.webView = webView
        if let pending = pendingURL {
            pendingURL = nil
            webView.load(URLRequest(url: pending))
        } else if webView.url == nil, let fallbackInitialURL {
            currentURLString = fallbackInitialURL.absoluteString
            webView.load(URLRequest(url: fallbackInitialURL))
        }
    }

    public func goBack() {
        webView?.goBack()
    }

    public func reloadOrStop(allowedHosts overrideAllowedHosts: Set<String>? = nil) {
        guard let webView else { return }
        if webView.isLoading {
            webView.stopLoading()
        } else {
            loadError = nil
            blockedNavigationNotice = nil
            let effectiveAllowedHosts = overrideAllowedHosts ?? self.allowedHosts ?? OfficialAuthURLValidator.defaultAllowedHosts
            if webView.url == nil {
                if let url = OfficialAuthURLValidator.validatedURL(currentURLString, allowedHosts: effectiveAllowedHosts) {
                    webView.load(URLRequest(url: url))
                } else {
                    blockedNavigationNotice = "Blocked non-official host. Use System Browser if your account requires custom corporate SSO."
                }
            } else {
                webView.reload()
            }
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
}

// MARK: - Native Isolated WKWebView Representable (WKWebsiteDataStore(forIdentifier:))

#if os(macOS)
private struct NativeIsolatedAuthWebView: NSViewRepresentable {
    let accountId: String
    let allowedHosts: Set<String>
    let initialURL: URL?
    let controller: IsolatedAuthWebController

    func makeCoordinator() -> IsolatedAuthNavigationCoordinator {
        IsolatedAuthNavigationCoordinator(controller: controller, allowedHosts: allowedHosts)
    }

    func makeNSView(context: Context) -> WKWebView {
        let config = AccountIsolatedWebProfileManager.shared.makeWebViewConfiguration(forAccountId: accountId)
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.setValue(false, forKey: "drawsBackground")
        controller.allowedHosts = allowedHosts
        controller.attach(webView, fallbackInitialURL: initialURL)
        return webView
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {
        context.coordinator.allowedHosts = allowedHosts
        controller.allowedHosts = allowedHosts
        if controller.webView !== nsView {
            controller.attach(nsView, fallbackInitialURL: initialURL)
        }
    }
}
#elseif os(iOS)
private struct NativeIsolatedAuthWebView: UIViewRepresentable {
    let accountId: String
    let allowedHosts: Set<String>
    let initialURL: URL?
    let controller: IsolatedAuthWebController

    func makeCoordinator() -> IsolatedAuthNavigationCoordinator {
        IsolatedAuthNavigationCoordinator(controller: controller, allowedHosts: allowedHosts)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = AccountIsolatedWebProfileManager.shared.makeWebViewConfiguration(forAccountId: accountId)
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.isOpaque = false
        webView.backgroundColor = .clear
        controller.allowedHosts = allowedHosts
        controller.attach(webView, fallbackInitialURL: initialURL)
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        context.coordinator.allowedHosts = allowedHosts
        controller.allowedHosts = allowedHosts
        if controller.webView !== uiView {
            controller.attach(uiView, fallbackInitialURL: initialURL)
        }
    }
}
#endif

@MainActor
private final class IsolatedAuthNavigationCoordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
    private let controller: IsolatedAuthWebController
    var allowedHosts: Set<String>

    init(controller: IsolatedAuthWebController, allowedHosts: Set<String>) {
        self.controller = controller
        self.allowedHosts = allowedHosts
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

        let isMainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        if !isMainFrame {
            // Subframes inside an official login page still must use HTTPS (never javascript:/file:/http:).
            if url.scheme?.lowercased() == "https", url.user == nil, url.password == nil {
                return .allow
            }
            return .cancel
        }

        if OfficialAuthURLValidator.validatedURL(absolute, allowedHosts: allowedHosts) != nil {
            controller.blockedNavigationNotice = nil
            return .allow
        }

        let blockedTarget = url.host ?? url.scheme ?? "unknown destination"
        controller.blockedNavigationNotice = "Blocked non-official host (\(blockedTarget)). Use System Browser if your account requires custom corporate SSO."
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
           let validated = OfficialAuthURLValidator.validatedURL(url.absoluteString, allowedHosts: allowedHosts)
        {
            webView.load(URLRequest(url: validated))
        }
        return nil
    }

    private func handleLoadError(_ error: Error, webView: WKWebView) {
        let nsError = error as NSError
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

// MARK: - Multi-Method Account Re-Auth Sheet (macOS + iOS, Obsidian Liquid Glass)

public struct AccountReauthSheetView: View {
    @Bindable var store: VibemuxStore
    public let accountId: String

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openURL) private var openURL

    #if os(iOS)
    @State private var selectedMethod: AccountReauthMethod = .cliLogin
    #else
    @State private var selectedMethod: AccountReauthMethod = .inAppProfile
    #endif
    @State private var webController = IsolatedAuthWebController()
    @State private var activeRunOverride: AccountReauthRunPublic?
    @State private var webViewNonce = 0
    @State private var isClearingProfile = false
    @State private var showClearConfirmation = false
    @State private var copiedDeviceCode = false
    @State private var copiedOfficialURL = false
    @State private var copyFeedbackTask: Task<Void, Never>?
    @State private var didAutoVerifyRunId: String?

    public init(store: VibemuxStore, accountId: String) {
        self.store = store
        self.accountId = accountId
    }

    private var account: AccountRecord? {
        store.accounts.first(where: { $0.id == accountId })
    }

    private var profile: AccountAuthProfileStatus {
        if let live = store.accountAuthProfiles[accountId] {
            return live
        }
        if let account {
            return AccountAuthProfileStatus.fallback(for: account)
        }
        return AccountAuthProfileStatus(
            accountId: accountId,
            provider: .anthropic,
            label: accountId,
            profileDir: "",
            profileDirExists: false,
            browserProfileUuid: AccountBrowserProfileIdentity.uuidString(forAccountId: accountId),
            authState: .unknown,
            authStateReason: "Inspecting authentication status from Mac daemon…",
            supportedMethods: AccountReauthMethod.allCases,
            officialLoginUrl: OfficialAuthURLValidator.defaultOfficialLoginURL(for: .anthropic),
            allowedAuthHosts: Array(OfficialAuthURLValidator.defaultAllowedHosts(for: .anthropic)).sorted(),
            cliLoginCommand: "claude auth login"
        )
    }

    private var activeRun: AccountReauthRunPublic? {
        profile.activeReauth ?? activeRunOverride
    }

    private var isBusy: Bool {
        store.activeReauthAccountIds.contains(accountId)
    }

    private var shortUUID: String {
        profile.shortProfileUUID
    }

    private var allowedHosts: Set<String> {
        profile.resolvedAllowedHosts
    }

    private var currentValidatedURL: URL? {
        if let current = OfficialAuthURLValidator.validatedURL(webController.currentURLString, allowedHosts: allowedHosts) {
            return current
        }
        if let detected = activeRun?.validatedDetectedAuthURL(allowedHosts: allowedHosts) {
            return detected
        }
        return profile.validatedOfficialLoginURL
    }

    private var isPollingActiveRun: Bool {
        activeRun?.status.isActive == true
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            macHeader
            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            #endif

            VStack(spacing: 12) {
                #if os(iOS)
                iosMacHostBanner
                #endif

                methodPickerBar

                Group {
                    switch selectedMethod {
                    case .inAppProfile:
                        inAppIsolatedProfilePane
                    case .systemBrowser:
                        systemBrowserPane
                    case .cliLogin:
                        cliDeviceCodePane
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .padding(14)
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(minWidth: 740, idealWidth: 840, minHeight: 580, idealHeight: 660)
        #else
        .navigationTitle(profile.label)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                authStatePill(profile.authState)
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") { dismiss() }
            }
        }
        #endif
        .task(id: accountId) {
            if let status = await store.fetchAccountAuthStatus(accountId: accountId, silent: true) {
                activeRunOverride = status.activeReauth
            }
            if let runStatus = await store.fetchAccountReauthStatus(accountId: accountId, silent: true) {
                activeRunOverride = runStatus.run ?? runStatus.profile.activeReauth
            }
        }
        .task(id: "\(accountId)-\(isPollingActiveRun)-\(activeRun?.runId ?? "none")") {
            guard isPollingActiveRun else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(1200))
                guard !Task.isCancelled else { break }
                if let res = await store.fetchAccountReauthStatus(accountId: accountId, silent: true) {
                    let latestRun = res.run ?? res.profile.activeReauth
                    activeRunOverride = latestRun
                    if let latestRun, !latestRun.status.isActive {
                        if latestRun.status.isSuccess, didAutoVerifyRunId != latestRun.runId {
                            didAutoVerifyRunId = latestRun.runId
                            _ = await store.verifyAccountAuth(accountId: accountId)
                        }
                        break
                    }
                    if latestRun == nil {
                        break
                    }
                }
            }
        }
        .confirmationDialog(
            "Clear Isolated Browser Profile?",
            isPresented: $showClearConfirmation,
            titleVisibility: .visible
        ) {
            Button("Clear Profile \(shortUUID)", role: .destructive) {
                Task { await clearIsolatedProfile() }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Removes local cookies, SSO sessions, and storage for \(profile.label) (\(shortUUID)) only. Other accounts are untouched.")
        }
        .onDisappear {
            copyFeedbackTask?.cancel()
            copyFeedbackTask = nil
        }
    }

    // MARK: - macOS Header

    #if os(macOS)
    private var macHeader: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(profile.label)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)

                    VibemuxGlassBadge(profile.provider.cliLabel)

                    authStatePill(profile.authState)
                }

                    Text("Isolated sign-in · \(profile.accountId)")
                        .font(.system(size: 11.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
            }

            Spacer(minLength: 10)

            VibemuxGlassButton("Verify", systemImage: "checkmark.shield", compact: true) {
                Task { _ = await store.verifyAccountAuth(accountId: accountId) }
            }
            .disabled(isBusy)
            .accessibilityIdentifier("account.reauth.verify")

            VibemuxGlassIconButton(
                systemImage: "xmark",
                size: 24,
                iconSize: 9.5,
                accessibilityLabel: "Close"
            ) {
                dismiss()
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }
    #endif

    // MARK: - iOS Banner ("Mac Hosts Your CLI Accounts — No Phone Sign-In Required")

    #if os(iOS)
    private var iosMacHostBanner: some View {
        VibemuxGlassCard(cornerRadius: 14, padding: 12, useGlass: true) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "desktopcomputer.and.macbook")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .padding(.top, 2)

                VStack(alignment: .leading, spacing: 3) {
                    Text("Managed on Your Mac")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Text("Credentials stay on \(store.pairedHostDisplayName). Check status or trigger re-auth from here.")
                        .font(.system(size: 11.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityIdentifier("account.reauth.ios.macHostBanner")
    }
    #endif

    // MARK: - Method Picker & Isolation Summary

    private var methodPickerBar: some View {
        let methods = profile.supportedMethods.isEmpty ? AccountReauthMethod.allCases : profile.supportedMethods

        return VStack(alignment: .leading, spacing: 8) {
            VibemuxGlassSegmentedControl(
                options: methods,
                selection: $selectedMethod,
                fullWidth: true
            ) { $0.title }
            .accessibilityIdentifier("account.reauth.methodPicker")

            HStack(spacing: 8) {
                VibemuxGlassBadge(
                    "Isolated Profile · \(shortUUID)",
                    icon: "lock.rectangle.stack"
                )
                .help(profile.storageIsolationNote)
                .accessibilityIdentifier("account.reauth.profileBadge")

                Spacer(minLength: 4)

                #if os(iOS)
                VibemuxGlassButton("Verify", systemImage: "checkmark.shield", compact: true) {
                    Task { _ = await store.verifyAccountAuth(accountId: accountId) }
                }
                .disabled(isBusy)
                .accessibilityIdentifier("account.reauth.verify")
                #else
                Text("Cookies stay isolated to this account")
                    .font(.system(size: 11))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(1)
                    .truncationMode(.tail)
                #endif
            }
        }
    }

    // MARK: - Method 1: In-App Isolated Profile (WKWebsiteDataStore(forIdentifier:))

    private var inAppIsolatedProfilePane: some View {
        VStack(spacing: 10) {
            // Browser controls bar
            LiquidGlassGroup(spacing: 6) {
                HStack(spacing: 6) {
                    VibemuxGlassIconButton(
                        systemImage: "chevron.left",
                        size: 26,
                        iconSize: 11,
                        accessibilityLabel: "Back"
                    ) {
                        webController.goBack()
                    }
                    .disabled(!webController.canGoBack || isClearingProfile)
                    .help("Back")

                    VibemuxGlassIconButton(
                        systemImage: webController.isLoading ? "xmark" : "arrow.clockwise",
                        size: 26,
                        iconSize: 11,
                        accessibilityLabel: webController.isLoading ? "Stop Loading" : "Reload"
                    ) {
                        webController.reloadOrStop(allowedHosts: allowedHosts)
                    }
                    .disabled(isClearingProfile)
                    .help(webController.isLoading ? "Stop Loading" : "Reload")

                    HStack(spacing: 6) {
                        Image(systemName: "lock.fill")
                            .font(.system(size: 10))
                            .foregroundStyle(VibemuxTheme.emerald)
                        Text(currentValidatedURL?.host ?? profile.validatedOfficialLoginURL?.host ?? "Official HTTPS")
                            .font(.system(size: 11.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.middle)
                        Spacer(minLength: 0)
                        if webController.isLoading {
                            ProgressView()
                                .controlSize(.mini)
                        }
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5.5)
                    .background(VibemuxTheme.fieldSurface(for: colorScheme), in: Capsule())
                    .overlay(
                        Capsule()
                            .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                            .allowsHitTesting(false)
                    )

                    Button {
                        if let target = currentValidatedURL {
                            openURL(target)
                        }
                    } label: {
                        #if os(iOS)
                        Image(systemName: "safari")
                        #else
                        Label("Browser", systemImage: "safari")
                        #endif
                    }
                    .vibemuxPillButton(compact: true)
                    .disabled(currentValidatedURL == nil)
                    .accessibilityLabel("Open in System Browser")
                    .help("Open in System Browser")

                    Button(role: .destructive) {
                        showClearConfirmation = true
                    } label: {
                        #if os(iOS)
                        Image(systemName: "trash")
                        #else
                        Label("Clear Profile", systemImage: "trash")
                        #endif
                    }
                    .vibemuxPillButton(destructive: true, compact: true)
                    .disabled(isClearingProfile)
                    .accessibilityLabel("Clear Profile")
                    .accessibilityIdentifier("account.reauth.clearProfile")
                }
            }

            if let blocked = webController.blockedNavigationNotice {
                VibemuxGlassCard(cornerRadius: 11, padding: 10, tint: VibemuxTheme.amber) {
                    HStack(spacing: 8) {
                        Image(systemName: "shield.lefthalf.filled.badge.checkmark")
                            .foregroundStyle(VibemuxTheme.amber)
                        Text(blocked)
                            .font(.system(size: 11.5))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 6)
                        if let official = profile.validatedOfficialLoginURL {
                            Button("System Browser") {
                                openURL(official)
                            }
                            .vibemuxPillButton(compact: true)
                        }
                    }
                }
            }

            if let loadError = webController.loadError {
                VibemuxGlassCard(cornerRadius: 11, padding: 10, tint: VibemuxTheme.amber) {
                    HStack(spacing: 8) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .foregroundStyle(VibemuxTheme.amber)
                        Text(loadError)
                            .font(.system(size: 11.5))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(2)
                        Spacer()
                        Button("Retry") {
                            webController.reloadOrStop(allowedHosts: allowedHosts)
                        }
                        .vibemuxPillButton(compact: true)
                    }
                }
            }

            ZStack {
                if isClearingProfile {
                    VStack(spacing: 10) {
                        ProgressView()
                        Text("Clearing isolated browser profile \(shortUUID)…")
                            .font(.system(size: 12))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    NativeIsolatedAuthWebView(
                        accountId: accountId,
                        allowedHosts: allowedHosts,
                        initialURL: activeRun?.validatedDetectedAuthURL(allowedHosts: allowedHosts) ?? profile.validatedOfficialLoginURL,
                        controller: webController
                    )
                    .id("\(accountId)-\(webViewNonce)")
                }
            }
            .frame(maxWidth: .infinity, minHeight: 320, maxHeight: .infinity)
            .background(VibemuxTheme.elevatedSurface(for: colorScheme))
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 1)
                    .allowsHitTesting(false)
            )
        }
    }

    // MARK: - Method 2: System Browser

    private var systemBrowserPane: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                VibemuxGlassCard(cornerRadius: 16, padding: 14, useGlass: true) {
                    VStack(alignment: .leading, spacing: 14) {
                        VStack(alignment: .leading, spacing: 6) {
                            Label("Sign In with Browser", systemImage: "safari")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            Text("Opens the official sign-in page in your default browser — best for passkeys, security keys, or SSO.")
                                .font(.system(size: 12))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .fixedSize(horizontal: false, vertical: true)
                        }

                        VStack(alignment: .leading, spacing: 8) {
                            Text("LOGIN URL")
                                .font(.system(size: 10, weight: .semibold))
                                .tracking(0.6)
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                            HStack(spacing: 8) {
                                Image(systemName: "lock.fill")
                                    .font(.system(size: 11))
                                    .foregroundStyle(VibemuxTheme.emerald)
                                Text(profile.validatedOfficialLoginURL?.absoluteString ?? profile.officialLoginUrl)
                                    .font(.system(size: 12, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                                Spacer()
                                Button(copiedOfficialURL ? "Copied" : "Copy") {
                                    if let url = profile.validatedOfficialLoginURL {
                                        PlatformClipboard.copy(url.absoluteString)
                                        scheduleCopyFeedback(isDeviceCode: false)
                                    }
                                }
                                .vibemuxPillButton(compact: true, tint: copiedOfficialURL ? VibemuxTheme.emerald : nil)
                            }
                            .padding(10)
                            .background(VibemuxTheme.fieldSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                            )

                            DisclosureGroup("Verified Domains") {
                                ScrollView(.horizontal, showsIndicators: false) {
                                    HStack(spacing: 6) {
                                        ForEach(Array(allowedHosts).sorted(), id: \.self) { host in
                                            VibemuxGlassBadge(host)
                                        }
                                    }
                                    .padding(.top, 4)
                                }
                            }
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        }

                        ScrollView(.horizontal, showsIndicators: false) {
                            LiquidGlassGroup(spacing: 8) {
                                HStack(spacing: 8) {
                                    Button {
                                        if let url = activeRun?.validatedDetectedAuthURL(allowedHosts: allowedHosts) ?? profile.validatedOfficialLoginURL {
                                            openURL(url)
                                        }
                                    } label: {
                                        Label("Open Login", systemImage: "arrow.up.right.square")
                                            .lineLimit(1)
                                    }
                                    .vibemuxPillButton(prominent: true)
                                    .disabled(profile.validatedOfficialLoginURL == nil)
                                    .accessibilityIdentifier("account.reauth.openSystemBrowser")

                                    Button {
                                        Task {
                                            if let res = await store.startAccountReauth(accountId: accountId, method: .systemBrowser) {
                                                activeRunOverride = res.run ?? res.profile.activeReauth
                                                if let detected = res.run?.validatedDetectedAuthURL(allowedHosts: allowedHosts) {
                                                    openURL(detected)
                                                }
                                            }
                                        }
                                    } label: {
                                        Label("Start CLI Callback", systemImage: "terminal")
                                            .lineLimit(1)
                                    }
                                    .vibemuxPillButton()
                                    .disabled(isBusy || isPollingActiveRun)

                                    Button {
                                        Task { _ = await store.verifyAccountAuth(accountId: accountId) }
                                    } label: {
                                        Label("Verify", systemImage: "checkmark.shield")
                                            .lineLimit(1)
                                    }
                                    .vibemuxPillButton()
                                    .disabled(isBusy)
                                }
                            }
                        }
                    }
                }

                if let run = activeRun {
                    reauthRunCard(run)
                }
            }
        }
    }

    // MARK: - Method 3: Official CLI / Device Code

    private var cliDeviceCodePane: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                VibemuxGlassCard(cornerRadius: 16, padding: 14, useGlass: true) {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(spacing: 8) {
                            Label("Sign In via CLI", systemImage: "terminal")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            Spacer()
                            authStatePill(profile.authState)
                        }

                        if !profile.authStateReason.isEmpty {
                            Text(profile.authStateReason)
                                .font(.system(size: 12))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        }

                        ScrollView(.horizontal, showsIndicators: false) {
                            LiquidGlassGroup(spacing: 8) {
                                HStack(spacing: 8) {
                                    Button {
                                        Task {
                                            if let res = await store.startAccountReauth(accountId: accountId, method: .cliLogin) {
                                                activeRunOverride = res.run ?? res.profile.activeReauth
                                            }
                                        }
                                    } label: {
                                        Label(
                                            isPollingActiveRun ? "Signing In…" : "Start CLI Login",
                                            systemImage: "play.fill"
                                        )
                                        .lineLimit(1)
                                    }
                                    .vibemuxPillButton(prominent: true)
                                    .disabled(isBusy || isPollingActiveRun)
                                    .accessibilityIdentifier("account.reauth.startCLI")

                                    if isPollingActiveRun {
                                        Button(role: .destructive) {
                                            Task {
                                                if let res = await store.cancelAccountReauth(accountId: accountId) {
                                                    activeRunOverride = res.run ?? res.profile.activeReauth
                                                }
                                            }
                                        } label: {
                                            Label("Cancel", systemImage: "stop.fill")
                                                .lineLimit(1)
                                        }
                                        .vibemuxPillButton(destructive: true)
                                        .disabled(isBusy)
                                        .accessibilityIdentifier("account.reauth.cancelCLI")
                                    }

                                    Button {
                                        Task { _ = await store.verifyAccountAuth(accountId: accountId) }
                                    } label: {
                                        Label("Verify", systemImage: "checkmark.shield")
                                            .lineLimit(1)
                                    }
                                    .vibemuxPillButton()
                                    .disabled(isBusy)
                                }
                            }
                        }

                        DisclosureGroup("Technical Details") {
                            VStack(alignment: .leading, spacing: 6) {
                                metadataRow(label: "Command", value: profile.cliLoginCommand.isEmpty ? "Official provider CLI" : profile.cliLoginCommand)
                                metadataRow(
                                    label: "Config Folder",
                                    value: profile.profileDir.isEmpty ? "Default" : profile.profileDir
                                )
                                metadataRow(
                                    label: "Browser Profile",
                                    value: profile.browserProfileUuid
                                )
                                if let lastReauthAt = profile.lastReauthAt, lastReauthAt > 0 {
                                    metadataRow(
                                        label: "Last Sign-In",
                                        value: VibemuxFormat.relativeTime(fromEpochMs: lastReauthAt)
                                    )
                                }
                            }
                            .padding(10)
                            .background(VibemuxTheme.fieldSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                            )
                            .padding(.top, 6)
                        }
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                }

                if let run = activeRun {
                    reauthRunCard(run)
                }
            }
        }
    }

    // MARK: - Live Re-Auth Run Card (Detected Official URL, Device Code, Redacted Tail)

    private func reauthRunCard(_ run: AccountReauthRunPublic) -> some View {
        VibemuxGlassCard(cornerRadius: 16, padding: 14, useGlass: true) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Circle()
                        .fill(run.status.tintColor)
                        .frame(width: 8, height: 8)
                    Text("Sign-In Progress · \(run.status.label)")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    if run.status.isActive {
                        ProgressView()
                            .controlSize(.mini)
                    }
                    Spacer()
                    if let exitCode = run.exitCode {
                        VibemuxGlassBadge("exit \(exitCode)")
                    }
                }

                if let detectedURL = run.validatedDetectedAuthURL(allowedHosts: allowedHosts) {
                    VibemuxGlassCard(cornerRadius: 11, padding: 10, tint: VibemuxTheme.emerald) {
                        VStack(alignment: .leading, spacing: 8) {
                            Label("Sign-In Link Ready", systemImage: "checkmark.shield.fill")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.emerald)

                            Text(detectedURL.absoluteString)
                                .font(.system(size: 11, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .lineLimit(2)
                                .truncationMode(.middle)
                                .textSelection(.enabled)

                            LiquidGlassGroup(spacing: 8) {
                                HStack(spacing: 8) {
                                    Button {
                                        selectedMethod = .inAppProfile
                                        webController.load(detectedURL)
                                    } label: {
                                        Label("Open In-App", systemImage: "lock.rectangle.stack")
                                    }
                                    .vibemuxPillButton(prominent: true, compact: true)
                                    .accessibilityIdentifier("account.reauth.openDetectedInIsolatedProfile")

                                    Button {
                                        openURL(detectedURL)
                                    } label: {
                                        Label("Browser", systemImage: "safari")
                                    }
                                    .vibemuxPillButton(compact: true)
                                }
                            }
                        }
                    }
                }

                if let code = run.deviceCode, !code.isEmpty {
                    VibemuxGlassCard(cornerRadius: 11, padding: 12) {
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("DEVICE CODE")
                                    .font(.system(size: 9.5, weight: .semibold))
                                    .tracking(0.5)
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                Text(code)
                                    .font(.system(size: 18, weight: .bold, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .textSelection(.enabled)
                            }
                            Spacer()
                            Button {
                                PlatformClipboard.copy(code)
                                PlatformHaptics.success()
                                scheduleCopyFeedback(isDeviceCode: true)
                            } label: {
                                Label(copiedDeviceCode ? "Copied" : "Copy Device Code", systemImage: copiedDeviceCode ? "checkmark" : "doc.on.doc")
                            }
                            .vibemuxPillButton(compact: true, tint: copiedDeviceCode ? VibemuxTheme.emerald : nil)
                            .accessibilityIdentifier("account.reauth.copyDeviceCode")
                        }
                    }
                }

                if let err = run.error, !err.isEmpty {
                    HStack(spacing: 6) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .font(.system(size: 11))
                            .foregroundStyle(VibemuxTheme.rose)
                        Text(err)
                            .font(.system(size: 11.5))
                            .foregroundStyle(VibemuxTheme.rose)
                    }
                }

                if !run.safeOutputTail.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("CLI OUTPUT")
                            .font(.system(size: 9.5, weight: .semibold))
                            .tracking(0.5)
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        ScrollView {
                            Text(run.safeOutputTail)
                                .font(.system(size: 11, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .textSelection(.enabled)
                        }
                        .frame(maxHeight: 130)
                        .padding(10)
                        .background(VibemuxTheme.terminalSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                        )
                    }
                }
            }
        }
    }

    // MARK: - Helpers

    private func authStatePill(_ state: AccountAuthState) -> some View {
        VibemuxGlassBadge(state.label, icon: state.systemImage, tint: state.tintColor)
    }

    private func metadataRow(label: String, value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(label)
                .font(.system(size: 11))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .frame(width: 96, alignment: .leading)
            Text(value)
                .font(.system(size: 11, design: .monospaced))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .lineLimit(1)
                .truncationMode(.middle)
                .textSelection(.enabled)
            Spacer(minLength: 0)
        }
    }

    private func scheduleCopyFeedback(isDeviceCode: Bool) {
        copiedDeviceCode = isDeviceCode
        copiedOfficialURL = !isDeviceCode
        copyFeedbackTask?.cancel()
        copyFeedbackTask = Task {
            try? await Task.sleep(for: .seconds(1.5))
            guard !Task.isCancelled else { return }
            copiedDeviceCode = false
            copiedOfficialURL = false
        }
    }

    private func clearIsolatedProfile() async {
        isClearingProfile = true
        webController.webView = nil
        webController.canGoBack = false
        webController.canGoForward = false
        webController.loadError = nil
        webController.blockedNavigationNotice = nil
        try? await Task.sleep(for: .milliseconds(80))
        _ = await store.clearIsolatedBrowserProfile(accountId: accountId)
        webViewNonce += 1
        isClearingProfile = false
    }
}
