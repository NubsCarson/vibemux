import SwiftUI

// MARK: - Nubstack @vault Memory & Zero-Leak Secret Pointer Picker

public struct VaultPickerPopover: View {
    private enum FilterTab: String, CaseIterable, Identifiable {
        case all = "All"
        case memory = "Memory"
        case secrets = "Secrets"

        var id: String { rawValue }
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
        guard filterTab != .memory else { return [] }
        return results?.secrets ?? []
    }

    private var isVaultAvailable: Bool {
        if let results { return results.available }
        if let status = store.vaultStatus { return status.available }
        return true
    }

    public var body: some View {
        VStack(spacing: 0) {
            headerBar

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            searchAndFilterBar

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            resultsBody
        }
        #if os(macOS)
        .frame(width: 400, height: 420)
        #endif
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        .onAppear {
            if !isSheet {
                searchFocused = true
            }
            Task {
                await store.refreshVaultStatus(silent: true)
                await performSearch(for: query)
            }
        }
        .onChange(of: initialQuery) { _, next in
            if next != query {
                query = next
                scheduleSearch(for: next)
            }
        }
        .onChange(of: query) { _, next in
            scheduleSearch(for: next)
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
                    .fill(VibemuxTheme.workingBlue.opacity(0.16))
                    .frame(width: 24, height: 24)
                Image(systemName: "cube.transparent")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.workingBlue)
            }

            VStack(alignment: .leading, spacing: 1) {
                Text("Nubstack Vault")
                    .font(.system(size: 13, weight: .semibold))
                if let status = store.vaultStatus, status.available {
                    Text("\(status.itemCount) memories · \(status.secretCount) secret pointers")
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(.secondary)
                } else {
                    Text("Memory search & zero-leak secret pointers")
                        .font(.system(size: 10.5))
                        .foregroundStyle(.secondary)
                }
            }

            Spacer(minLength: 4)

            if let status = store.vaultStatus {
                HStack(spacing: 4) {
                    Circle()
                        .fill(status.available ? VibemuxTheme.emerald : VibemuxTheme.slate)
                        .frame(width: 6, height: 6)
                    Text(status.available ? (status.daemonListening ? "Live" : "Local DB") : "Offline")
                        .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(status.available ? VibemuxTheme.emerald : .secondary)
                }
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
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

                TextField("Search Nubstack memory & secret labels…", text: $query)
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
                        sectionHeader("MEMORY ITEMS (\(filteredItems.count))", symbol: "doc.text.magnifyingglass", tint: VibemuxTheme.workingBlue)

                        ForEach(filteredItems) { item in
                            vaultItemRow(item)
                        }
                    }

                    if !filteredSecrets.isEmpty {
                        HStack(spacing: 6) {
                            sectionHeader("ENCRYPTED SECRETS (\(filteredSecrets.count))", symbol: "lock.shield.fill", tint: VibemuxTheme.emerald)
                            Spacer()
                            Text("Pointer only")
                                .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.emerald)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 1.5)
                                .background(VibemuxTheme.emerald.opacity(0.14), in: Capsule())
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

    private func sectionHeader(_ title: String, symbol: String, tint: Color) -> some View {
        HStack(spacing: 5) {
            Image(systemName: symbol)
                .font(.system(size: 9.5, weight: .semibold))
                .foregroundStyle(tint)
            Text(title)
                .font(.system(size: 9.5, weight: .semibold))
                .tracking(0.5)
                .foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 4)
        .padding(.vertical, 2)
    }

    private func vaultItemRow(_ item: VaultItemRecord) -> some View {
        Button {
            PlatformHaptics.lightImpact()
            onSelectItem(item)
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(item.displayTitle)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                        .truncationMode(.tail)

                    Spacer(minLength: 4)

                    if !item.space.isEmpty {
                        Text(item.space)
                            .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.workingBlue)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1.5)
                            .background(VibemuxTheme.workingBlue.opacity(0.14), in: Capsule())
                            .fixedSize()
                    }
                    if !item.kind.isEmpty {
                        Text(item.kind)
                            .font(.system(size: 9.5, design: .monospaced))
                            .foregroundStyle(.tertiary)
                            .fixedSize()
                    }
                }

                if !item.snippet.isEmpty {
                    Text(item.snippet)
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.5)
            )
            .contentShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    private func vaultSecretRow(_ secret: VaultSecretRecord) -> some View {
        Button {
            PlatformHaptics.lightImpact()
            onSelectSecret(secret)
        } label: {
            HStack(spacing: 9) {
                Image(systemName: "lock.shield.fill")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.emerald)
                    .frame(width: 24, height: 24)
                    .background(VibemuxTheme.emerald.opacity(0.14), in: RoundedRectangle(cornerRadius: 6, style: .continuous))

                VStack(alignment: .leading, spacing: 1.5) {
                    Text(secret.displayLabel)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                    Text("cred_id: \(secret.credId) · safe MCP handle")
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }

                Spacer(minLength: 4)

                Image(systemName: "plus.circle")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.emerald)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(VibemuxTheme.emerald.opacity(colorScheme == .dark ? 0.08 : 0.07), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .strokeBorder(VibemuxTheme.emerald.opacity(0.24), lineWidth: 0.75)
            )
            .contentShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    // MARK: - Search Execution

    private func scheduleSearch(for text: String) {
        searchTask?.cancel()
        searchTask = Task {
            try? await Task.sleep(nanoseconds: 170_000_000)
            guard !Task.isCancelled else { return }
            await performSearch(for: text)
        }
    }

    private func performSearch(for text: String) async {
        isLoading = true
        defer { isLoading = false }
        let res = await store.searchVault(query: text.trimmingCharacters(in: .whitespacesAndNewlines), limit: 12, includeSecrets: true)
        guard !Task.isCancelled else { return }
        if let res {
            results = res
        } else {
            results = VaultSearchResponse(ok: true, available: false, items: [], secrets: [])
        }
    }
}
