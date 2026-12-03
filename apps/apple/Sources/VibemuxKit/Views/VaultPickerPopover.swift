import SwiftUI

// MARK: - Nubstack @vault Memory & Zero-Leak Secret Pointer Picker (Obsidian Monochrome + Tap-to-Preview)

public struct VaultPickerPopover: View {
    private enum FilterTab: String, CaseIterable, Identifiable {
        case all = "All"
        case notes = "Notes"
        case chats = "Chats"
        case secrets = "Secrets"

        var id: String { rawValue }

        var searchKind: VaultSearchKind {
            switch self {
            case .notes: .notes
            case .chats: .chats
            case .all, .secrets: .all
            }
        }
    }

    @Bindable var store: VibemuxStore
    public let initialQuery: String
    public let isSheet: Bool
    public let onSelectItem: (VaultItemRecord) -> Void
    public let onSelectSecret: (VaultSecretRecord) -> Void
    public let onDismiss: () -> Void

    @Environment(\.colorScheme) private var colorScheme
    @State private var query: String
    @State private var filterTab: FilterTab = .all
    @State private var results: VaultSearchResponse?
    @State private var isLoading = false
    @State private var searchTask: Task<Void, Never>?
    @State private var previewingItem: VaultItemRecord?
    @State private var previewDetail: VaultItemDetailRecord?
    @State private var isLoadingPreview = false
    @State private var hoveredRowId: String?
    @FocusState private var searchFocused: Bool

    public init(
        store: VibemuxStore,
        initialQuery: String = "",
        isSheet: Bool = false,
        onSelectItem: @escaping (VaultItemRecord) -> Void,
        onSelectSecret: @escaping (VaultSecretRecord) -> Void,
        onDismiss: @escaping () -> Void = {}
    ) {
        self.store = store
        self.initialQuery = initialQuery
        self.isSheet = isSheet
        self.onSelectItem = onSelectItem
        self.onSelectSecret = onSelectSecret
        self.onDismiss = onDismiss
        _query = State(initialValue: initialQuery)
    }

    private var filteredItems: [VaultItemRecord] {
        guard filterTab != .secrets else { return [] }
        return results?.items ?? []
    }

    private var filteredSecrets: [VaultSecretRecord] {
        guard filterTab == .all || filterTab == .secrets else { return [] }
        return results?.secrets ?? []
    }

    private var isVaultAvailable: Bool {
        if let results { return results.available }
        if let status = store.vaultStatus { return status.available }
        return true
    }

    public var body: some View {
        Group {
            if let item = previewingItem {
                itemPreviewView(item)
                    .transition(.move(edge: .trailing).combined(with: .opacity))
            } else {
                VStack(spacing: 0) {
                    headerBar

                    Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                    searchAndFilterBar

                    Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                    resultsBody
                }
                .transition(.opacity)
            }
        }
        #if os(macOS)
        .frame(width: 420, height: 448)
        #endif
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        .animation(VibemuxMotion.panelSpring, value: previewingItem?.id)
        .onAppear {
            if !isSheet {
                searchFocused = true
            }
            Task {
                await store.refreshVaultStatus(silent: true)
                await performSearch(for: query, tab: filterTab)
            }
        }
        .onChange(of: initialQuery) { _, next in
            if next != query {
                query = next
                scheduleSearch(for: next, tab: filterTab)
            }
        }
        .onChange(of: query) { _, next in
            scheduleSearch(for: next, tab: filterTab)
        }
        .onChange(of: filterTab) { _, nextTab in
            scheduleSearch(for: query, tab: nextTab)
        }
        .onDisappear {
            searchTask?.cancel()
        }
    }

    // MARK: - Header

    private var headerBar: some View {
        HStack(spacing: 8) {
            ZStack {
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(VibemuxTheme.hoverSurface(for: colorScheme))
                    .frame(width: 24, height: 24)
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                    .frame(width: 24, height: 24)
                Image(systemName: "cube.transparent")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
            }

            VStack(alignment: .leading, spacing: 1) {
                Text("Nubstack Vault")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                if let status = store.vaultStatus, status.available {
                    Text("\(status.itemCount) memories · \(status.secretCount) secret pointers")
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                } else {
                    Text("Memory search & zero-leak secret pointers")
                        .font(.system(size: 10.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
            }

            Spacer(minLength: 4)

            if let status = store.vaultStatus {
                HStack(spacing: 4.5) {
                    Circle()
                        .fill(status.available ? VibemuxTheme.emerald : VibemuxTheme.slate)
                        .frame(width: 5.5, height: 5.5)
                    Text(status.available ? (status.daemonListening ? "Live" : "Local") : "Offline")
                        .font(.system(size: 9.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
                .padding(.horizontal, 7.5)
                .padding(.vertical, 3)
                .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                .overlay(
                    Capsule()
                        .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.5)
                )
                .fixedSize()
            }

            if isSheet {
                Button("Done") {
                    onDismiss()
                }
                .font(.subheadline.weight(.semibold))
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
    }

    // MARK: - Search & Filter

    private var searchAndFilterBar: some View {
        VStack(spacing: 8) {
            HStack(spacing: 7) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(.secondary)

                TextField("Search Nubstack notes, chats & secret labels…", text: $query)
                    .textFieldStyle(.plain)
                    .font(.system(size: 12.5))
                    .focused($searchFocused)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    #endif

                if isLoading {
                    ProgressView().controlSize(.mini)
                } else if !query.isEmpty {
                    Button {
                        query = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 11.5))
                            .foregroundStyle(.tertiary)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: false)

            Picker("Filter", selection: $filterTab) {
                ForEach(FilterTab.allCases) { tab in
                    Text(tab.rawValue).tag(tab)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .controlSize(.small)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    // MARK: - Results List

    @ViewBuilder
    private var resultsBody: some View {
        if !isVaultAvailable {
            VStack(spacing: 10) {
                Image(systemName: "cube.transparent")
                    .font(.system(size: 24, weight: .light))
                    .foregroundStyle(.secondary)
                Text("Nubstack Vault Unavailable")
                    .font(.system(size: 13.5, weight: .semibold))
                Text("No readable Nubstack SQLite store detected at ~/.nubstack/nubstack.db on the daemon host.")
                    .font(.system(size: 11.5))
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 280)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(20)
        } else if isLoading && results == nil {
            VStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("Searching Nubstack Vault…")
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if filteredItems.isEmpty && filteredSecrets.isEmpty {
            VStack(spacing: 8) {
                Image(systemName: "tray")
                    .font(.system(size: 22, weight: .light))
                    .foregroundStyle(.tertiary)
                Text(query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "No Vault entries yet" : "No matches for “\(query)”")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(20)
        } else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 6) {
                    if !filteredItems.isEmpty {
                        sectionHeader("MEMORIES (\(filteredItems.count))", symbol: "doc.text")

                        ForEach(filteredItems) { item in
                            vaultItemRow(item)
                        }
                    }

                    if !filteredSecrets.isEmpty {
                        HStack(spacing: 6) {
                            sectionHeader("ENCRYPTED SECRETS (\(filteredSecrets.count))", symbol: "lock.shield")
                            Spacer()
                            Text("Pointer only")
                                .font(.system(size: 9.5, weight: .medium, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .padding(.horizontal, 6.5)
                                .padding(.vertical, 2)
                                .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                        }
                        .padding(.top, filteredItems.isEmpty ? 0 : 6)

                        ForEach(filteredSecrets) { secret in
                            vaultSecretRow(secret)
                        }
                    }
                }
                .padding(10)
            }
        }
    }

    private func sectionHeader(_ title: String, symbol: String) -> some View {
        HStack(spacing: 5) {
            Image(systemName: symbol)
                .font(.system(size: 9.5, weight: .medium))
                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
            Text(title)
                .font(.system(size: 9.5, weight: .semibold))
                .tracking(0.5)
                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
        }
        .padding(.horizontal, 4)
        .padding(.vertical, 2)
    }

    private func vaultItemRow(_ item: VaultItemRecord) -> some View {
        let isHovered = hoveredRowId == "item:\(item.id)"

        return HStack(alignment: .center, spacing: 8) {
            Button {
                PlatformHaptics.lightImpact()
                openItemPreview(item)
            } label: {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(item.displayTitle)
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.tail)

                        Spacer(minLength: 4)

                        Text(item.displayKindLabel)
                            .font(.system(size: 9.5, weight: .medium, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1.5)
                            .background(Color.primary.opacity(0.06), in: Capsule())
                            .fixedSize()

                        if !item.space.isEmpty, item.space.lowercased() != item.displayKindLabel.lowercased() {
                            Text(item.space)
                                .font(.system(size: 9.5, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                .lineLimit(1)
                                .fixedSize()
                        }
                    }

                    if !item.snippet.isEmpty {
                        Text(item.snippet)
                            .font(.system(size: 11.5))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            Button {
                PlatformHaptics.lightImpact()
                onSelectItem(item)
            } label: {
                Image(systemName: "plus.circle")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .frame(width: 24, height: 24)
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .help("Attach memory directly to chat")
            .accessibilityLabel("Attach \(item.displayTitle)")
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(
            isHovered ? VibemuxTheme.hoverSurface(for: colorScheme) : VibemuxTheme.cardSurface(for: colorScheme),
            in: RoundedRectangle(cornerRadius: 9, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                .allowsHitTesting(false)
        )
        #if os(macOS)
        .onHover { hovering in
            hoveredRowId = hovering ? "item:\(item.id)" : (hoveredRowId == "item:\(item.id)" ? nil : hoveredRowId)
        }
        #endif
    }

    private func vaultSecretRow(_ secret: VaultSecretRecord) -> some View {
        let isHovered = hoveredRowId == "secret:\(secret.credId)"

        return Button {
            PlatformHaptics.lightImpact()
            onSelectSecret(secret)
        } label: {
            HStack(spacing: 9) {
                Image(systemName: "lock.shield.fill")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.emerald)
                    .frame(width: 24, height: 24)
                    .background(VibemuxTheme.hoverSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 6, style: .continuous))

                VStack(alignment: .leading, spacing: 1.5) {
                    Text(secret.displayLabel)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                    Text("cred_id: \(secret.credId) · safe MCP handle")
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.middle)
                }

                Spacer(minLength: 4)

                Image(systemName: "plus.circle")
                    .font(.system(size: 13.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                isHovered ? VibemuxTheme.hoverSurface(for: colorScheme) : VibemuxTheme.cardSurface(for: colorScheme),
                in: RoundedRectangle(cornerRadius: 9, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                    .allowsHitTesting(false)
            )
            .contentShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
        }
        .buttonStyle(.plain)
        #if os(macOS)
        .onHover { hovering in
            hoveredRowId = hovering ? "secret:\(secret.credId)" : (hoveredRowId == "secret:\(secret.credId)" ? nil : hoveredRowId)
        }
        #endif
    }

    // MARK: - Calm Obsidian Tap-to-Preview Detail Pane

    private func itemPreviewView(_ item: VaultItemRecord) -> some View {
        let resolvedTitle = previewDetail?.displayTitle ?? item.displayTitle
        let resolvedKind = previewDetail?.displayKindLabel ?? item.displayKindLabel
        let resolvedSpace = previewDetail?.space ?? item.space
        let resolvedBody = (previewDetail?.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
            ? previewDetail!.body
            : item.snippet

        return VStack(spacing: 0) {
            HStack(spacing: 8) {
                Button {
                    PlatformHaptics.lightImpact()
                    previewingItem = nil
                    previewDetail = nil
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "chevron.left")
                            .font(.system(size: 10.5, weight: .semibold))
                        Text("Back")
                            .font(.system(size: 12, weight: .medium))
                    }
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                }
                .buttonStyle(.plain)

                Spacer(minLength: 4)

                Text(resolvedKind)
                    .font(.system(size: 10, weight: .medium, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2.5)
                    .background(Color.primary.opacity(0.06), in: Capsule())

                if !resolvedSpace.isEmpty, resolvedSpace.lowercased() != resolvedKind.lowercased() {
                    Text(resolvedSpace)
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        .lineLimit(1)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    Text(resolvedTitle)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .textSelection(.enabled)

                    if !item.logicalPath.isEmpty {
                        Text(item.logicalPath)
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }

                    if isLoadingPreview && previewDetail == nil {
                        HStack(spacing: 8) {
                            ProgressView().controlSize(.mini)
                            Text("Loading full memory…")
                                .font(.system(size: 11.5))
                                .foregroundStyle(.secondary)
                        }
                        .padding(.top, 4)
                    }

                    Text(resolvedBody.isEmpty ? "No text content available." : resolvedBody)
                        .font(.system(size: 12.5))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme).opacity(0.90))
                        .lineSpacing(4)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(14)
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            HStack(spacing: 8) {
                Text("Secret-scrubbed preview")
                    .font(.system(size: 10.5))
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                Spacer()
                Button {
                    PlatformHaptics.lightImpact()
                    onSelectItem(previewDetail?.asVaultItemRecord ?? item)
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "plus")
                            .font(.system(size: 10.5, weight: .bold))
                        Text("Attach to Chat")
                            .font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(colorScheme == .dark ? VibemuxTheme.obsidianCanvas : Color.white)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(
                        colorScheme == .dark ? VibemuxTheme.primaryInk(for: .dark) : VibemuxTheme.obsidianSurface,
                        in: Capsule()
                    )
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.75))
        }
    }

    private func openItemPreview(_ item: VaultItemRecord) {
        previewingItem = item
        previewDetail = nil
        isLoadingPreview = true
        Task {
            let detail = await store.fetchVaultItemDetail(id: item.id)
            if previewingItem?.id == item.id {
                previewDetail = detail
                isLoadingPreview = false
            }
        }
    }

    // MARK: - Search Execution

    private func scheduleSearch(for text: String, tab: FilterTab) {
        searchTask?.cancel()
        searchTask = Task {
            try? await Task.sleep(nanoseconds: 170_000_000)
            guard !Task.isCancelled else { return }
            await performSearch(for: text, tab: tab)
        }
    }

    private func performSearch(for text: String, tab: FilterTab) async {
        isLoading = true
        defer { isLoading = false }
        let includeSecrets = (tab == .all || tab == .secrets)
        let res = await store.searchVault(
            query: text.trimmingCharacters(in: .whitespacesAndNewlines),
            limit: 12,
            includeSecrets: includeSecrets,
            kind: tab.searchKind
        )
        guard !Task.isCancelled else { return }
        if let res {
            results = res
        } else {
            results = VaultSearchResponse(ok: true, available: false, items: [], secrets: [])
        }
    }
}
