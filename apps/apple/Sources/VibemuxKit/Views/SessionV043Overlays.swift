import SwiftUI

// MARK: - Prompt Cache Frost / Countdown Badge (v0.4.3)

public struct PromptCacheFrostBadge: View {
    public let cache: PromptCacheStatus
    @Environment(\.colorScheme) private var colorScheme
    @State private var showDetailsPopover = false

    public init(cache: PromptCacheStatus) {
        self.cache = cache
    }

    public var body: some View {
        TimelineView(.periodic(from: .now, by: 1.0)) { context in
            let nowMs = context.date.timeIntervalSince1970 * 1000
            let state = cache.liveState(nowMs: nowMs)
            let label = cache.countdownLabel(nowMs: nowMs)
            let tint = badgeColor(for: state)
            let symbol = badgeSymbol(for: state)

            Button {
                PlatformHaptics.lightImpact()
                showDetailsPopover.toggle()
            } label: {
                HStack(spacing: 4.5) {
                    Image(systemName: symbol)
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(tint)

                    Text(label)
                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(state == .cold ? VibemuxTheme.secondaryInk(for: colorScheme) : tint)
                        .monospacedDigit()

                    if state == .cooling || state == .cold, let cost = cache.formattedColdCost {
                        Text(cost)
                            .font(.system(size: 9.5, weight: .medium, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    }
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 3.5)
                .background(
                    Capsule().fill(tint.opacity(colorScheme == .dark ? 0.14 : 0.10))
                )
                .overlay(
                    Capsule()
                        .strokeBorder(tint.opacity(colorScheme == .dark ? 0.36 : 0.28), lineWidth: 1)
                )
            }
            .buttonStyle(.plain)
            .help(tooltipText(state: state, label: label))
            .popover(isPresented: $showDetailsPopover, arrowEdge: .bottom) {
                popoverContent(nowMs: nowMs, state: state, label: label, tint: tint)
            }
        }
    }

    private func badgeColor(for state: PromptCacheState) -> Color {
        switch state {
        case .warm: VibemuxTheme.emerald
        case .cooling: VibemuxTheme.amber
        case .cold: Color(red: 0.45, green: 0.72, blue: 0.94)
        case .unknown: VibemuxTheme.slate
        }
    }

    private func badgeSymbol(for state: PromptCacheState) -> String {
        switch state {
        case .warm: "flame.fill"
        case .cooling: "thermometer.medium"
        case .cold: "snowflake"
        case .unknown: "clock"
        }
    }

    private func tooltipText(state: PromptCacheState, label: String) -> String {
        var parts = ["Prompt cache: \(state.displayName) (\(label))"]
        if cache.estimatedContextTokens > 0 {
            parts.append("~\(cache.estimatedContextTokens.formatted()) ctx tokens")
        }
        if let warning = cache.coldRebuildWarning, !warning.isEmpty {
            parts.append(warning)
        }
        return parts.joined(separator: " · ")
    }

    private func popoverContent(nowMs: Double, state: PromptCacheState, label: String, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: badgeSymbol(for: state))
                    .foregroundStyle(tint)
                Text("Prompt Cache · \(state.displayName)")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Spacer()
                VibemuxGlassBadge(label, tint: tint)
            }

            if cache.estimatedContextTokens > 0 {
                HStack {
                    Text("Estimated Context")
                        .font(.system(size: 11))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Spacer()
                    Text("\(cache.estimatedContextTokens.formatted()) tokens")
                        .font(.system(size: 11, weight: .medium, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                }
            }

            if let cost = cache.formattedColdCost {
                HStack {
                    Text("Est. Cold Rebuild")
                        .font(.system(size: 11))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Spacer()
                    Text(cost)
                        .font(.system(size: 11, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.amber)
                }
            }

            if let warning = cache.coldRebuildWarning, !warning.isEmpty {
                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
                Label(warning, systemImage: "exclamationmark.triangle.fill")
                    .font(.system(size: 11))
                    .foregroundStyle(VibemuxTheme.amber)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(12)
        .frame(width: 260)
    }
}

// MARK: - Dev Servers Port Chips (v0.4.3)

public struct DevServerPortChipsBar: View {
    @Bindable var store: VibemuxStore
    public let servers: [DevServerEntry]
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openURL) private var openURL

    public init(store: VibemuxStore, servers: [DevServerEntry]) {
        self.store = store
        self.servers = servers
    }

    public var body: some View {
        HStack(spacing: 5) {
            ForEach(servers) { server in
                let preferred = server.preferredOpenURL(daemonBaseURL: store.config.baseURL)
                Button {
                    PlatformHaptics.lightImpact()
                    openDevServer(server, preferredURL: preferred)
                } label: {
                    HStack(spacing: 4) {
                        Circle()
                            .fill(VibemuxTheme.emerald)
                            .frame(width: 5, height: 5)
                        Text(":\(server.port)")
                            .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        if !server.shortCommandLabel.isEmpty && server.shortCommandLabel != ":\(server.port)" {
                            Text(server.shortCommandLabel)
                                .font(.system(size: 10, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .lineLimit(1)
                        }
                        if server.tailscaleUrl != nil {
                            Image(systemName: "network")
                                .font(.system(size: 8.5, weight: .medium))
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        }
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3.5)
                    .background(
                        Capsule().fill(VibemuxTheme.subtleFill(for: colorScheme))
                    )
                    .overlay(
                        Capsule()
                            .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                    )
                }
                .buttonStyle(.plain)
                .help("\(server.command.isEmpty ? "Dev Server" : server.command) · \(preferred) (tap to open)")
                .contextMenu {
                    Button {
                        store.openWebPreview(url: preferred, title: ":\(server.port) · \(server.shortCommandLabel)")
                    } label: {
                        Label("Open in Preview Pane", systemImage: "globe")
                    }
                    if let local = URL(string: server.url) {
                        Button {
                            openURL(local)
                        } label: {
                            Label("Open Local (\(server.url))", systemImage: "arrow.up.right.square")
                        }
                    }
                    if let tsStr = server.tailscaleUrl, let tsURL = URL(string: tsStr) {
                        Button {
                            openURL(tsURL)
                        } label: {
                            Label("Open Tailscale URL", systemImage: "network")
                        }
                    }
                    Divider()
                    Button {
                        PlatformClipboard.copy(preferred)
                        store.showBanner(.info, "Copied \(preferred)")
                    } label: {
                        Label("Copy URL", systemImage: "doc.on.doc")
                    }
                }
            }
        }
    }

    private func openDevServer(_ server: DevServerEntry, preferredURL: String) {
        if let proxyPath = server.proxyPath, !proxyPath.isEmpty {
            let cleanBase = store.config.baseURL.hasSuffix("/")
                ? String(store.config.baseURL.dropLast())
                : store.config.baseURL
            let full = proxyPath.hasPrefix("/") ? "\(cleanBase)\(proxyPath)" : "\(cleanBase)/\(proxyPath)"
            store.openWebPreview(url: full, title: ":\(server.port) · \(server.shortCommandLabel)")
        } else {
            store.openWebPreview(url: preferredURL, title: ":\(server.port) · \(server.shortCommandLabel)")
        }
    }
}

// MARK: - Always-Resume Watchdog Toggle Pill (v0.4.3)

public struct AlwaysResumeTogglePill: View {
    @Bindable var store: VibemuxStore
    public let session: SessionRecord
    @Environment(\.colorScheme) private var colorScheme

    public init(store: VibemuxStore, session: SessionRecord) {
        self.store = store
        self.session = session
    }

    public var body: some View {
        let enabled = store.isAlwaysResumeEnabled(for: session)
        let state = session.alwaysResumeState
        let isBusy = store.isTogglingAlwaysResumeSessionIds.contains(session.id)
        let tint: Color = {
            if !enabled { return VibemuxTheme.secondaryInk(for: colorScheme) }
            switch state?.status ?? .watching {
            case .exhausted: return VibemuxTheme.rose
            case .scheduled, .resuming: return VibemuxTheme.amber
            case .watching, .idle: return VibemuxTheme.emerald
            }
        }()

        let statusText: String = {
            guard enabled else { return "Always-Resume" }
            if let st = state {
                switch st.status {
                case .scheduled:
                    return "Auto-Resume (\(st.attempts)/\(st.maxAttempts))"
                case .resuming:
                    return "Resuming…"
                case .exhausted:
                    return "Exhausted"
                case .watching, .idle:
                    return "Always-Resume"
                }
            }
            return "Always-Resume"
        }()

        Button {
            PlatformHaptics.lightImpact()
            Task {
                _ = await store.setSessionAlwaysResume(sessionId: session.id, enabled: !enabled)
            }
        } label: {
            HStack(spacing: 4.5) {
                if isBusy {
                    ProgressView().controlSize(.mini)
                } else {
                    Image(systemName: enabled ? "arrow.clockwise.circle.fill" : "arrow.clockwise.circle")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(tint)
                }
                Text(statusText)
                    .font(.system(size: 10.5, weight: enabled ? .semibold : .medium))
                    .foregroundStyle(enabled ? tint : VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(1)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 3.5)
            .background(
                Capsule().fill(
                    enabled
                        ? tint.opacity(colorScheme == .dark ? 0.16 : 0.11)
                        : VibemuxTheme.subtleFill(for: colorScheme)
                )
            )
            .overlay(
                Capsule()
                    .strokeBorder(
                        enabled ? tint.opacity(0.42) : VibemuxTheme.hairline(for: colorScheme),
                        lineWidth: 1
                    )
            )
        }
        .buttonStyle(.plain)
        .disabled(isBusy || session.archived)
        .help(helpText(enabled: enabled, state: state))
    }

    private func helpText(enabled: Bool, state: AlwaysResumeState?) -> String {
        if !enabled {
            return "Enable Always-Resume watchdog to auto-resume after transient 5xx or usage-limit resets"
        }
        var parts = ["Always-Resume watchdog active (\(state?.status.displayName ?? "Watching"))"]
        if let reason = state?.reason, !reason.isEmpty {
            parts.append(reason)
        }
        if let st = state, st.attempts > 0 {
            parts.append("attempts \(st.attempts)/\(st.maxAttempts)")
        }
        return parts.joined(separator: " · ")
    }
}

// MARK: - Compact Session Utility Bar (Prompt Cache + Dev Servers + Child Alerts + Always-Resume + OSC 7577)

public struct SessionUtilityStripView: View {
    @Bindable var store: VibemuxStore
    public let session: SessionRecord
    @Environment(\.colorScheme) private var colorScheme

    public init(store: VibemuxStore, session: SessionRecord) {
        self.store = store
        self.session = session
    }

    public var body: some View {
        let servers = store.devServers(for: session.id)
        let cache = session.promptCache
        let childAlerts = session.childAlerts ?? []
        let blockedChildren = max(session.blockedChildCount ?? 0, childAlerts.count)
        let resumeStatus = store.resumeStatus(for: session.id)
        let hasResumeInfo = resumeStatus?.record != nil || resumeStatus?.tokenActive == true
        let showBar = !session.isCoordinator && !session.archived && (
            cache != nil
                || !servers.isEmpty
                || blockedChildren > 0
                || store.isAlwaysResumeEnabled(for: session)
                || hasResumeInfo
                || session.alive
        )

        if showBar {
            VStack(spacing: 0) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 7) {
                        if let cache {
                            PromptCacheFrostBadge(cache: cache)
                        }

                        if !servers.isEmpty {
                            DevServerPortChipsBar(store: store, servers: servers)
                        }

                        if blockedChildren > 0 {
                            Button {
                                PlatformHaptics.lightImpact()
                                if let firstChild = childAlerts.first {
                                    store.selectSession(firstChild.childSessionId)
                                }
                            } label: {
                                HStack(spacing: 4.5) {
                                    Image(systemName: "exclamationmark.triangle.fill")
                                        .font(.system(size: 9.5, weight: .semibold))
                                        .foregroundStyle(VibemuxTheme.amber)
                                    Text(
                                        blockedChildren == 1
                                            ? "1 Child Blocked"
                                            : "\(blockedChildren) Children Blocked"
                                    )
                                    .font(.system(size: 10.5, weight: .semibold))
                                    .foregroundStyle(VibemuxTheme.amber)
                                }
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3.5)
                                .background(Capsule().fill(VibemuxTheme.amber.opacity(0.14)))
                                .overlay(Capsule().strokeBorder(VibemuxTheme.amber.opacity(0.38), lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                            .help(childAlerts.first?.message ?? "Sub-agent needs attention")
                        }

                        AlwaysResumeTogglePill(store: store, session: session)

                        if hasResumeInfo {
                            let hasRec = resumeStatus?.record != nil
                            let trusted = resumeStatus?.trustEvaluation?.trusted == true
                            Button {
                                store.activeSheet = .sessionResume(sessionId: session.id)
                            } label: {
                                HStack(spacing: 4) {
                                    Image(systemName: hasRec ? "arrow.clockwise.circle.fill" : "checkmark.shield")
                                        .font(.system(size: 9.5, weight: .semibold))
                                        .foregroundStyle(
                                            hasRec
                                                ? (trusted ? VibemuxTheme.emerald : VibemuxTheme.amber)
                                                : VibemuxTheme.secondaryInk(for: colorScheme)
                                        )
                                    Text(hasRec ? "OSC 7577" : "Resume Armed")
                                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                }
                                .padding(.horizontal, 7.5)
                                .padding(.vertical, 3.5)
                                .background(Capsule().fill(VibemuxTheme.subtleFill(for: colorScheme)))
                                .overlay(Capsule().strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                            .help("Inspect OSC 7577 Program Resume status & trust rules")
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 6)
                }
                .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.62))

                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            }
        }
    }
}

// MARK: - Keep-Awake Indicator Chip (v0.4.3)

public struct KeepAwakeIndicatorChip: View {
    @Bindable var store: VibemuxStore
    public let compact: Bool
    @Environment(\.colorScheme) private var colorScheme

    public init(store: VibemuxStore, compact: Bool = true) {
        self.store = store
        self.compact = compact
    }

    public var body: some View {
        if let ka = store.keepAwakeStatus, ka.supported {
            let tint: Color = ka.active
                ? VibemuxTheme.emerald
                : (ka.enabled ? VibemuxTheme.secondaryInk(for: colorScheme) : VibemuxTheme.tertiaryInk(for: colorScheme))
            let icon = ka.active ? "cup.and.saucer.fill" : "cup.and.saucer"

            Button {
                PlatformHaptics.lightImpact()
                Task { _ = await store.setKeepAwakeEnabled(!ka.enabled) }
            } label: {
                HStack(spacing: 4) {
                    if store.isUpdatingKeepAwake {
                        ProgressView().controlSize(.mini)
                    } else {
                        Image(systemName: icon)
                            .font(.system(size: compact ? 9.5 : 10.5, weight: .semibold))
                            .foregroundStyle(tint)
                    }
                    if !compact || ka.active {
                        Text(ka.active ? "Awake" : (ka.enabled ? "Armed" : "Off"))
                            .font(.system(size: compact ? 9.5 : 10.5, weight: .semibold, design: .monospaced))
                            .foregroundStyle(tint)
                            .lineLimit(1)
                    }
                }
                .padding(.horizontal, compact ? 6.5 : 8.5)
                .padding(.vertical, compact ? 3 : 4)
                .background(
                    Capsule().fill(
                        ka.active
                            ? VibemuxTheme.emerald.opacity(colorScheme == .dark ? 0.16 : 0.12)
                            : VibemuxTheme.subtleFill(for: colorScheme)
                    )
                )
                .overlay(
                    Capsule()
                        .strokeBorder(
                            ka.active
                                ? VibemuxTheme.emerald.opacity(0.38)
                                : VibemuxTheme.hairline(for: colorScheme),
                            lineWidth: 1
                        )
                )
            }
            .buttonStyle(.plain)
            .disabled(store.isUpdatingKeepAwake)
            .help("\(ka.summaryText) — click to \(ka.enabled ? "disable" : "enable") Keep-Awake")
        }
    }
}

// MARK: - Undo-Close Floating Liquid Glass Banner / Toast Stack (v0.4.3)

public struct UndoCloseBannerStack: View {
    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme

    public init(store: VibemuxStore) {
        self.store = store
    }

    public var body: some View {
        if !store.undoCloseEntries.isEmpty {
            TimelineView(.periodic(from: .now, by: 1.0)) { context in
                let nowMs = context.date.timeIntervalSince1970 * 1000
                let active = store.undoCloseEntries
                    .filter { !$0.isExpired(nowMs: nowMs) }
                    .sorted { $0.closedAt > $1.closedAt }

                if !active.isEmpty {
                    VStack(spacing: 8) {
                        ForEach(active.prefix(3)) { entry in
                            undoCloseToast(entry: entry, nowMs: nowMs)
                        }
                    }
                    .onChange(of: active.count) { _, newCount in
                        if newCount < store.undoCloseEntries.count {
                            store.pruneExpiredUndoCloseEntries(nowMs: nowMs)
                        }
                    }
                }
            }
        }
    }

    private func undoCloseToast(entry: UndoCloseEntry, nowMs: Double) -> some View {
        let remaining = entry.remainingSeconds(nowMs: nowMs)
        let isRestoring = store.isRestoringUndoCloseSessionId == entry.sessionId
        let title = entry.branch.isEmpty ? entry.sessionId : entry.branch

        return HStack(spacing: 10) {
            Image(systemName: "arrow.uturn.backward.circle.fill")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(VibemuxTheme.amber)

            VStack(alignment: .leading, spacing: 1.5) {
                Text("Closed \(title)")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
                    .truncationMode(.middle)
                Text(
                    entry.ptyAlive
                        ? "PTY kept warm · expires in \(remaining)s"
                        : "Undo window expires in \(remaining)s"
                )
                .font(.system(size: 10.5, design: .monospaced))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .monospacedDigit()
            }

            Spacer(minLength: 8)

            VibemuxGlassButton(
                isRestoring ? "Restoring…" : "Undo",
                systemImage: "arrow.uturn.backward",
                prominent: true,
                compact: true,
                tint: VibemuxTheme.emerald
            ) {
                PlatformHaptics.success()
                Task { _ = await store.undoCloseSession(sessionId: entry.sessionId) }
            }
            .disabled(isRestoring)
            .fixedSize()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: true)
        .shadow(color: .black.opacity(colorScheme == .dark ? 0.36 : 0.14), radius: 16, y: 6)
        .frame(maxWidth: 440)
    }
}
