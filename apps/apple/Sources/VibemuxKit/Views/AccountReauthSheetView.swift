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
                        .lineLimit(1)

                    Text(profile.provider.cliLabel)
                        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())

                    authStatePill(profile.authState)
                }

                Text("Isolated Per-Account Auth · \(profile.accountId)")
                    .font(.system(size: 11.5))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }

            Spacer(minLength: 10)

            Button {
                Task { _ = await store.verifyAccountAuth(accountId: accountId) }
            } label: {
                Label("Verify Status", systemImage: "checkmark.shield")
                    .font(.system(size: 11.5, weight: .medium))
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
            .disabled(isBusy)
            .accessibilityIdentifier("account.reauth.verify")

            Button {
                dismiss()
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .font(.system(size: 16))
                    .foregroundStyle(.secondary)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }
    #endif

    // MARK: - iOS Banner ("Mac Hosts Your CLI Accounts — No Phone Sign-In Required")

    #if os(iOS)
    private var iosMacHostBanner: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "desktopcomputer.and.macbook")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .padding(.top, 2)

            VStack(alignment: .leading, spacing: 3) {
                Text("Mac Hosts Your CLI Accounts — No Phone Sign-In Required")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Text("CLI credentials live strictly on \(store.pairedHostDisplayName). Check status, trigger or monitor Mac re-auth, or optionally sign in via an isolated local mobile browser profile.")
                    .font(.system(size: 11.5))
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .vibemuxSmokedGlassSurface(cornerRadius: 14, colorScheme: colorScheme)
        .accessibilityIdentifier("account.reauth.ios.macHostBanner")
    }
    #endif

    // MARK: - Method Picker & Isolation Summary

    private var methodPickerBar: some View {
        VStack(alignment: .leading, spacing: 8) {
            Picker("Re-Auth Method", selection: $selectedMethod) {
                ForEach(profile.supportedMethods.isEmpty ? AccountReauthMethod.allCases : profile.supportedMethods) { method in
                    Text(method.title).tag(method)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .accessibilityIdentifier("account.reauth.methodPicker")

            HStack(spacing: 8) {
                Label("Isolated Profile · \(shortUUID) · Local Only", systemImage: "lock.rectangle.stack")
                    .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4)
                    .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                    .accessibilityIdentifier("account.reauth.profileBadge")

                Spacer(minLength: 4)

                #if os(iOS)
                Button {
                    Task { _ = await store.verifyAccountAuth(accountId: accountId) }
                } label: {
                    Label("Verify", systemImage: "checkmark.shield")
                        .font(.system(size: 11, weight: .medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.mini)
                .disabled(isBusy)
                .accessibilityIdentifier("account.reauth.verify")
                #else
                Text(profile.storageIsolationNote)
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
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
            HStack(spacing: 8) {
                Button {
                    webController.goBack()
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 12, weight: .medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .disabled(!webController.canGoBack || isClearingProfile)
                .help("Back")

                Button {
                    webController.reloadOrStop(allowedHosts: allowedHosts)
                } label: {
                    Image(systemName: webController.isLoading ? "xmark" : "arrow.clockwise")
                        .font(.system(size: 12, weight: .medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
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
                .padding(.vertical, 5)
                .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())

                Button {
                    if let target = currentValidatedURL {
                        openURL(target)
                    }
                } label: {
                    #if os(iOS)
                    Image(systemName: "safari")
                        .font(.system(size: 12, weight: .medium))
                    #else
                    Label("Browser", systemImage: "safari")
                        .font(.system(size: 11.5, weight: .medium))
                    #endif
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .disabled(currentValidatedURL == nil)
                .accessibilityLabel("Open in System Browser")
                .help("Open in System Browser")

                Button(role: .destructive) {
                    showClearConfirmation = true
                } label: {
                    #if os(iOS)
                    Image(systemName: "trash")
                        .font(.system(size: 12, weight: .medium))
                    #else
                    Label("Clear Profile", systemImage: "trash")
                        .font(.system(size: 11.5, weight: .medium))
                    #endif
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .disabled(isClearingProfile)
                .accessibilityLabel("Clear Profile")
                .accessibilityIdentifier("account.reauth.clearProfile")
            }

            if let blocked = webController.blockedNavigationNotice {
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
                        .buttonStyle(.bordered)
                        .controlSize(.mini)
                    }
                }
                .padding(10)
                .background(VibemuxTheme.amber.opacity(0.12), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .stroke(VibemuxTheme.amber.opacity(0.32), lineWidth: 1)
                )
            }

            if let loadError = webController.loadError {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(VibemuxTheme.amber)
                    Text(loadError)
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                    Spacer()
                    Button("Retry") {
                        webController.reloadOrStop(allowedHosts: allowedHosts)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.mini)
                }
                .padding(10)
                .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }

            ZStack {
                if isClearingProfile {
                    VStack(spacing: 10) {
                        ProgressView()
                        Text("Clearing isolated browser profile \(shortUUID)…")
                            .font(.system(size: 12))
                            .foregroundStyle(.secondary)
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
                    .stroke(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
            )
        }
    }

    // MARK: - Method 2: System Browser

    private var systemBrowserPane: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 8) {
                    Label("Official System Browser Sign-In", systemImage: "safari")
                        .font(.system(size: 14, weight: .semibold))
                    Text("Opens the official HTTPS provider sign-in page in your default browser. Best when using passkeys, hardware keys, or corporate SSO identity providers.")
                        .font(.system(size: 12))
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }

                VStack(alignment: .leading, spacing: 8) {
                    Text("Official Login Destination")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.secondary)

                    HStack(spacing: 8) {
                        Image(systemName: "lock.fill")
                            .font(.system(size: 11))
                            .foregroundStyle(VibemuxTheme.emerald)
                        Text(profile.validatedOfficialLoginURL?.absoluteString ?? profile.officialLoginUrl)
                            .font(.system(size: 12, design: .monospaced))
                            .lineLimit(1)
                            .truncationMode(.middle)
                        Spacer()
                        Button(copiedOfficialURL ? "Copied" : "Copy") {
                            if let url = profile.validatedOfficialLoginURL {
                                PlatformClipboard.copy(url.absoluteString)
                                scheduleCopyFeedback(isDeviceCode: false)
                            }
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.mini)
                    }
                    .padding(10)
                    .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            Text("Allowed hosts:")
                                .font(.system(size: 11))
                                .foregroundStyle(.secondary)
                                .fixedSize()
                            ForEach(Array(allowedHosts).sorted(), id: \.self) { host in
                                Text(host)
                                    .font(.system(size: 10.5, design: .monospaced))
                                    .foregroundStyle(.secondary)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                                    .fixedSize()
                            }
                        }
                    }
                }

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 10) {
                        Button {
                            if let url = activeRun?.validatedDetectedAuthURL(allowedHosts: allowedHosts) ?? profile.validatedOfficialLoginURL {
                                openURL(url)
                            }
                        } label: {
                            Label("Open Official Login", systemImage: "arrow.up.right.square")
                                .font(.system(size: 12.5, weight: .medium))
                                .lineLimit(1)
                        }
                        .vibemuxGlassButtonStyle(prominent: true)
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
                            Label("Start Mac CLI Callback", systemImage: "terminal")
                                .font(.system(size: 12, weight: .medium))
                                .lineLimit(1)
                        }
                        .buttonStyle(.bordered)
                        .disabled(isBusy || isPollingActiveRun)

                        Button {
                            Task { _ = await store.verifyAccountAuth(accountId: accountId) }
                        } label: {
                            Label("Verify Status", systemImage: "checkmark.shield")
                                .font(.system(size: 12, weight: .medium))
                                .lineLimit(1)
                        }
                        .buttonStyle(.bordered)
                        .disabled(isBusy)
                    }
                }

                if let run = activeRun {
                    reauthRunCard(run)
                }
            }
            .padding(14)
            .vibemuxSmokedGlassSurface(cornerRadius: 16, colorScheme: colorScheme)
        }
    }

    // MARK: - Method 3: Official CLI / Device Code

    private var cliDeviceCodePane: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 8) {
                        Label("Official CLI / Device Code Re-Auth", systemImage: "terminal")
                            .font(.system(size: 14, weight: .semibold))
                        Spacer()
                        authStatePill(profile.authState)
                    }

                    if !profile.authStateReason.isEmpty {
                        Text(profile.authStateReason)
                            .font(.system(size: 12))
                            .foregroundStyle(.secondary)
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        metadataRow(label: "CLI Command", value: profile.cliLoginCommand.isEmpty ? "Official provider CLI" : profile.cliLoginCommand)
                        metadataRow(
                            label: "Config Dir",
                            value: profile.profileDir.isEmpty ? "Default provider directory" : profile.profileDir
                        )
                        metadataRow(
                            label: "Browser Profile",
                            value: profile.browserProfileUuid
                        )
                        if let lastReauthAt = profile.lastReauthAt, lastReauthAt > 0 {
                            metadataRow(
                                label: "Last Re-Auth",
                                value: VibemuxFormat.relativeTime(fromEpochMs: lastReauthAt)
                            )
                        }
                    }
                    .padding(10)
                    .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            Button {
                                Task {
                                    if let res = await store.startAccountReauth(accountId: accountId, method: .cliLogin) {
                                        activeRunOverride = res.run ?? res.profile.activeReauth
                                    }
                                }
                            } label: {
                                Label(
                                    isPollingActiveRun ? "CLI Login Running…" : "Start Official CLI Login",
                                    systemImage: "play.fill"
                                )
                                .font(.system(size: 12, weight: .medium))
                                .lineLimit(1)
                            }
                            .vibemuxGlassButtonStyle(prominent: true)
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
                                        .font(.system(size: 12, weight: .medium))
                                        .lineLimit(1)
                                }
                                .buttonStyle(.bordered)
                                .disabled(isBusy)
                                .accessibilityIdentifier("account.reauth.cancelCLI")
                            }

                            Button {
                                Task { _ = await store.verifyAccountAuth(accountId: accountId) }
                            } label: {
                                Label("Verify Status", systemImage: "checkmark.shield")
                                    .font(.system(size: 12, weight: .medium))
                                    .lineLimit(1)
                            }
                            .buttonStyle(.bordered)
                            .disabled(isBusy)
                        }
                    }
                }
                .padding(14)
                .vibemuxSmokedGlassSurface(cornerRadius: 16, colorScheme: colorScheme)

                if let run = activeRun {
                    reauthRunCard(run)
                }
            }
        }
    }

    // MARK: - Live Re-Auth Run Card (Detected Official URL, Device Code, Redacted Tail)

    private func reauthRunCard(_ run: AccountReauthRunPublic) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Circle()
                    .fill(run.status.tintColor)
                    .frame(width: 8, height: 8)
                Text("CLI Re-Auth Run · \(run.status.label)")
                    .font(.system(size: 12.5, weight: .semibold))
                if run.status.isActive {
                    ProgressView()
                        .controlSize(.mini)
                }
                Spacer()
                if let exitCode = run.exitCode {
                    Text("exit \(exitCode)")
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(.secondary)
                }
            }

            if let detectedURL = run.validatedDetectedAuthURL(allowedHosts: allowedHosts) {
                VStack(alignment: .leading, spacing: 8) {
                    Label("Verified Official Auth URL Detected", systemImage: "checkmark.shield.fill")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.emerald)

                    Text(detectedURL.absoluteString)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                        .truncationMode(.middle)
                        .textSelection(.enabled)

                    HStack(spacing: 8) {
                        Button {
                            selectedMethod = .inAppProfile
                            webController.load(detectedURL)
                        } label: {
                            Label("Open in Isolated Profile", systemImage: "lock.rectangle.stack")
                                .font(.system(size: 11.5, weight: .medium))
                        }
                        .vibemuxGlassButtonStyle(prominent: true)
                        .accessibilityIdentifier("account.reauth.openDetectedInIsolatedProfile")

                        Button {
                            openURL(detectedURL)
                        } label: {
                            Label("System Browser", systemImage: "safari")
                                .font(.system(size: 11.5, weight: .medium))
                        }
                        .buttonStyle(.bordered)
                    }
                }
                .padding(10)
                .background(VibemuxTheme.emerald.opacity(0.08), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .stroke(VibemuxTheme.emerald.opacity(0.28), lineWidth: 1)
                )
            }

            if let code = run.deviceCode, !code.isEmpty {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Device Code")
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(.secondary)
                        Text(code)
                            .font(.system(size: 18, weight: .bold, design: .monospaced))
                            .textSelection(.enabled)
                    }
                    Spacer()
                    Button {
                        PlatformClipboard.copy(code)
                        PlatformHaptics.success()
                        scheduleCopyFeedback(isDeviceCode: true)
                    } label: {
                        Label(copiedDeviceCode ? "Copied" : "Copy Device Code", systemImage: copiedDeviceCode ? "checkmark" : "doc.on.doc")
                            .font(.system(size: 11.5, weight: .medium))
                    }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("account.reauth.copyDeviceCode")
                }
                .padding(12)
                .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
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
                    Text("Redacted CLI Output")
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(.secondary)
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
                            .stroke(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                    )
                }
            }
        }
        .padding(14)
        .vibemuxSmokedGlassSurface(cornerRadius: 16, colorScheme: colorScheme)
    }

    // MARK: - Helpers

    private func authStatePill(_ state: AccountAuthState) -> some View {
        HStack(spacing: 4) {
            Image(systemName: state.systemImage)
                .font(.system(size: 9.5, weight: .semibold))
            Text(state.label)
                .font(.system(size: 10, weight: .semibold, design: .monospaced))
        }
        .foregroundStyle(state.tintColor)
        .padding(.horizontal, 7)
        .padding(.vertical, 3)
        .background(state.tintColor.opacity(0.14), in: Capsule())
        .fixedSize()
    }

    private func metadataRow(label: String, value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(label)
                .font(.system(size: 11))
                .foregroundStyle(.secondary)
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
