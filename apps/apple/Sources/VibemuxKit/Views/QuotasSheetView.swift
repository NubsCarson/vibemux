import SwiftUI

public struct QuotasSheetView: View {
    @Bindable var store: VibemuxStore
    public let isPopover: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var showAddForm = false
    @State private var showProjectPinning = false
    @State private var accountId = ""
    @State private var provider: ProviderId = .anthropic
    @State private var label = ""
    @State private var profileDir = ""
    @State private var cap5hText = "1000"
    @State private var capWeeklyText = "5000"
    @State private var isSubmitting = false
    @State private var pinningProjectId: String?
    @State private var reauthTargetAccount: AccountRecord?

    public init(store: VibemuxStore, isPopover: Bool = false) {
        self.store = store
        self.isPopover = isPopover
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            VibemuxSheetHeader(
                "Quotas & Failover",
                subtitle: "Usage limits and automatic failover",
                showCloseButton: !isPopover
            ) {
                VibemuxGlassButton(
                    showAddForm ? "Close" : "Add",
                    systemImage: showAddForm ? "xmark" : "plus",
                    compact: true
                ) {
                    withAnimation(VibemuxMotion.panelSpring) { showAddForm.toggle() }
                }
            }
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let policy = store.snapshot?.quotaPolicy {
                        policyCard(policy)
                    }

                    if showAddForm {
                        addAccountDisclosure
                    }

                    if store.accounts.isEmpty {
                        emptyState
                    } else {
                        VibemuxGlassSection("Accounts (\(store.accounts.count))", icon: "person.2", card: false) {
                            VStack(spacing: 8) {
                                ForEach(store.accounts) { account in
                                    accountRow(account)
                                }
                            }
                        }
                    }

                    if !store.projects.isEmpty {
                        projectAccountPinningSection
                    }
                }
                .padding(16)
            }
            .clipped()
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(width: isPopover ? 484 : 560, height: isPopover ? 460 : 520)
        #else
        .navigationTitle("Quotas & Failover")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button(showAddForm ? "Close" : "Add") {
                    withAnimation(VibemuxMotion.panelSpring) { showAddForm.toggle() }
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") { dismiss() }
            }
        }
        #endif
        .task {
            await store.fetchAccountAuthProfiles(silent: true)
        }
        .sheet(item: $reauthTargetAccount) { target in
            Group {
                #if os(iOS)
                NavigationStack {
                    AccountReauthSheetView(store: store, accountId: target.id)
                }
                #else
                AccountReauthSheetView(store: store, accountId: target.id)
                #endif
            }
            .preferredColorScheme(store.appAppearance.colorScheme)
        }
    }

    private func policyCard(_ policy: QuotaPolicySnapshot) -> some View {
        VibemuxGlassCard(cornerRadius: 13, padding: 12) {
            VStack(alignment: .leading, spacing: 9) {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Cross-Provider Failover")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        Text("Switch between Claude, Codex, and Antigravity when all accounts hit rate limits.")
                            .font(.system(size: 11.5))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 8)
                    Toggle(
                        "",
                        isOn: Binding(
                            get: { policy.allowCrossProviderFailover },
                            set: { next in Task { await store.setCrossProviderFailover(next) } }
                        )
                    )
                    .labelsHidden()
                    .toggleStyle(.switch)
                }

                if !policy.blockedReason.isEmpty {
                    HStack(spacing: 6) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .font(.system(size: 11))
                            .foregroundStyle(VibemuxTheme.amber)
                        Text("Paused: \(policy.blockedReason)")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(VibemuxTheme.amber)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }

                HStack(spacing: 8) {
                    VibemuxGlassBadge("Failovers: \(policy.failoverCount)", monospaced: false)
                    if !policy.activeAccountId.isEmpty {
                        VibemuxGlassBadge("Active: \(policy.activeAccountId)", dotColor: VibemuxTheme.emerald)
                    }
                }
            }
        }
    }

    private func accountRow(_ account: AccountRecord) -> some View {
        let inCooldown = account.isInCooldown()
        let remainingSec = account.remainingCooldownSeconds()
        let authProfile = store.resolvedAccountAuthProfile(for: account)
        let authState = authProfile.authState
        let shortUUID = authProfile.shortProfileUUID

        return VibemuxGlassCard(cornerRadius: 12, padding: 12) {
            VStack(alignment: .leading, spacing: 9) {
                HStack(spacing: 7) {
                    Circle()
                        .fill(inCooldown ? VibemuxTheme.amber : (account.active ? VibemuxTheme.emerald : VibemuxTheme.slate))
                        .frame(width: 7, height: 7)

                    Text(account.label.isEmpty ? account.id : account.label)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.tail)

                    VibemuxGlassBadge(account.provider.cliLabel, monospaced: false)

                    if account.active {
                        VibemuxGlassBadge("Active", tint: VibemuxTheme.emerald, monospaced: false)
                    }

                    Spacer(minLength: 6)

                    if inCooldown {
                        VibemuxGlassBadge("Cooldown \(remainingSec)s", tint: VibemuxTheme.amber)
                    } else {
                        Button("Pause 60s") {
                            Task { await store.markAccountRateLimited(account.id, cooldownSeconds: 60, window: .fiveHour) }
                        }
                        .vibemuxPillButton(compact: true)
                        .help("Temporarily mark this account rate-limited for 60 seconds")
                        .fixedSize()
                    }
                }

                HStack(spacing: 6) {
                    VibemuxGlassBadge(
                        authState.label,
                        icon: authState.systemImage,
                        tint: authState.tintColor,
                        monospaced: false
                    )
                    .accessibilityIdentifier("account.authState.\(account.id)")

                    VibemuxGlassBadge(
                        shortUUID,
                        icon: "lock.rectangle.stack"
                    )
                    .help("Isolated browser profile: \(authProfile.browserProfileUuid)")
                    .accessibilityIdentifier("account.profileUuid.\(account.id)")

                    Spacer(minLength: 6)

                    VibemuxGlassButton("Re-Auth", systemImage: "person.badge.key", compact: true) {
                        #if os(macOS)
                        if isPopover {
                            dismiss()
                            store.activeSheet = .accountReauth(accountId: account.id)
                        } else {
                            reauthTargetAccount = account
                        }
                        #else
                        reauthTargetAccount = account
                        #endif
                    }
                    .fixedSize()
                    .accessibilityIdentifier("account.reauth.\(account.id)")
                }

                HStack(spacing: 14) {
                    quotaBar(
                        title: "5h Window",
                        fraction: account.fiveHourFraction,
                        detail: "\(Int(account.used5h))/\(Int(account.cap5h)) (\(account.fiveHourPercent)%)"
                    )
                    quotaBar(
                        title: "Weekly",
                        fraction: account.weeklyFraction,
                        detail: "\(Int(account.usedWeekly))/\(Int(account.capWeekly)) (\(account.weeklyPercent)%)"
                    )
                }
            }
        }
    }

    private func quotaBar(title: String, fraction: Double, detail: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                Text(title)
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(1)
                Spacer(minLength: 4)
                Text(detail)
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
            }
            GeometryReader { geo in
                let clamped = min(max(fraction, 0.0), 1.0)
                ZStack(alignment: .leading) {
                    Capsule().fill(VibemuxTheme.subtleFill(for: colorScheme))
                    Capsule()
                        .fill(VibemuxTheme.quotaColor(for: fraction))
                        .frame(width: clamped > 0 ? max(4, geo.size.width * clamped) : 0)
                }
            }
            .frame(height: 4.5)
        }
    }

    private var addAccountDisclosure: some View {
        VibemuxGlassSection("Add Account", icon: "person.badge.plus") {
            Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 8) {
                GridRow {
                    Text("ID")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassTextField("e.g. claude-work", text: $accountId, monospaced: true, compact: true)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        #endif
                }
                GridRow {
                    Text("Provider")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Picker("Provider", selection: $provider) {
                        ForEach(ProviderId.allCases) { p in
                            Text("\(p.cliLabel) (\(p.displayName))").tag(p)
                        }
                    }
                    .labelsHidden()
                    .pickerStyle(.menu)
                }
                GridRow {
                    Text("Name")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassTextField("e.g. Claude Work", text: $label, compact: true)
                }
                GridRow {
                    Text("Config Folder")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassTextField("Optional config directory", text: $profileDir, monospaced: true, compact: true)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        #endif
                }
                GridRow {
                    Text("Limits (5h / wk)")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    HStack(spacing: 8) {
                        VibemuxGlassTextField("5h limit", text: $cap5hText, monospaced: true, compact: true)
                        VibemuxGlassTextField("Weekly limit", text: $capWeeklyText, monospaced: true, compact: true)
                    }
                }
            }

            HStack(spacing: 8) {
                Spacer()
                Button("Cancel") {
                    withAnimation(VibemuxMotion.panelSpring) { showAddForm = false }
                }
                .vibemuxPillButton(compact: true)

                Button(isSubmitting ? "Adding…" : "Add Account") {
                    Task {
                        isSubmitting = true
                        let ok = await store.registerAccount(
                            id: accountId.trimmingCharacters(in: .whitespacesAndNewlines),
                            provider: provider,
                            label: label,
                            profileDir: profileDir,
                            cap5h: Double(cap5hText.trimmingCharacters(in: .whitespacesAndNewlines)),
                            capWeekly: Double(capWeeklyText.trimmingCharacters(in: .whitespacesAndNewlines))
                        )
                        isSubmitting = false
                        if ok {
                            accountId = ""
                            label = ""
                            profileDir = ""
                            showAddForm = false
                            await store.fetchAccountAuthProfiles(silent: true)
                        }
                    }
                }
                .vibemuxPillButton(prominent: true, compact: true)
                .disabled(accountId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || isSubmitting)
            }
            .padding(.top, 2)
        }
    }

    private var projectAccountPinningSection: some View {
        let pinnedCount = store.projects.filter {
            guard let id = $0.pinnedAccountId else { return false }
            return !id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }.count

        return VibemuxGlassCard(cornerRadius: 12, padding: 12) {
            DisclosureGroup(isExpanded: $showProjectPinning) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Assign a specific account to any project. Falls back automatically when rate-limited.")
                        .font(.system(size: 11))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .fixedSize(horizontal: false, vertical: true)

                    VStack(spacing: 6) {
                        ForEach(store.projects) { project in
                            let selectionBinding = Binding<String>(
                                get: { project.pinnedAccountId ?? "" },
                                set: { next in
                                    let current = project.pinnedAccountId ?? ""
                                    guard next != current else { return }
                                    Task {
                                        pinningProjectId = project.id
                                        _ = await store.setProjectPinnedAccount(
                                            projectId: project.id,
                                            accountId: next.isEmpty ? nil : next
                                        )
                                        pinningProjectId = nil
                                    }
                                }
                            )

                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 1.5) {
                                    Text(project.name)
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                        .lineLimit(1)
                                    Text(project.defaultBranch)
                                        .font(.system(size: 10, design: .monospaced))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                        .lineLimit(1)
                                }

                                Spacer(minLength: 8)

                                if pinningProjectId == project.id {
                                    ProgressView().controlSize(.mini)
                                }

                                Picker("Pinned Account", selection: selectionBinding) {
                                    Text("Auto").tag("")
                                    if let pinnedId = project.pinnedAccountId,
                                       !pinnedId.isEmpty,
                                       !store.accounts.contains(where: { $0.id == pinnedId })
                                    {
                                        Text("\(pinnedId) (missing)").tag(pinnedId)
                                    }
                                    ForEach(store.accounts) { account in
                                        let display = account.label.isEmpty ? account.id : account.label
                                        Text("\(display) (\(account.provider.cliLabel))").tag(account.id)
                                    }
                                }
                                .labelsHidden()
                                .pickerStyle(.menu)
                                .controlSize(.small)
                                .disabled(pinningProjectId == project.id || store.accounts.isEmpty)
                                .accessibilityIdentifier("project.accountPin.\(project.id)")
                            }
                            .padding(.vertical, 4)
                            .padding(.horizontal, 8)
                            .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                        }
                    }
                }
                .padding(.top, 8)
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "pin")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Text("Pin Project Account")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Spacer(minLength: 6)
                    VibemuxGlassBadge(
                        pinnedCount > 0 ? "\(pinnedCount) pinned" : "Auto",
                        tint: pinnedCount > 0 ? VibemuxTheme.emerald : nil,
                        monospaced: false
                    )
                }
            }
            .tint(VibemuxTheme.secondaryInk(for: colorScheme))
        }
    }

    private var emptyState: some View {
        VibemuxGlassCard(cornerRadius: 14, padding: 24) {
            VStack(spacing: 8) {
                Image(systemName: "gauge.with.dots.needle.67percent")
                    .font(.system(size: 24, weight: .light))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                Text("No accounts added")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Text("Add Claude, Codex, or Antigravity accounts to track usage limits and automatic failover.")
                    .font(.system(size: 12))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity)
        }
    }
}
