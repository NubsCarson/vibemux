import SwiftUI

public struct QuotasSheetView: View {
    @Bindable var store: VibemuxStore
    public let isPopover: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var showAddForm = false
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
                subtitle: "Official CLI profile pools & 5h / weekly caps",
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
                        VibemuxGlassSection("CLI Profiles (\(store.accounts.count))", icon: "person.2", card: false) {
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
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(width: isPopover ? 492 : 580, height: isPopover ? 470 : 530)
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
            #if os(iOS)
            NavigationStack {
                AccountReauthSheetView(store: store, accountId: target.id)
            }
            #else
            AccountReauthSheetView(store: store, accountId: target.id)
            #endif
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
                        Text("Allow switching between Claude, Codex, and Antigravity when all same-provider accounts hit cooldown.")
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
                        Text("Blocked: \(policy.blockedReason)")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(VibemuxTheme.amber)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }

                HStack(spacing: 8) {
                    VibemuxGlassBadge("Failovers: \(policy.failoverCount)")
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

                    VibemuxGlassBadge(account.provider.cliLabel)

                    if account.active {
                        VibemuxGlassBadge("ACTIVE", tint: VibemuxTheme.emerald)
                    }

                    Spacer(minLength: 6)

                    if inCooldown {
                        VibemuxGlassBadge("Cooldown \(remainingSec)s", tint: VibemuxTheme.amber)
                    } else {
                        Button("Rate-Limit 60s") {
                            Task { await store.markAccountRateLimited(account.id, cooldownSeconds: 60, window: .fiveHour) }
                        }
                        .vibemuxPillButton(compact: true)
                        .fixedSize()
                    }
                }

                // Live auth status badge + isolated browser profile UUID pill + Re-Auth trigger
                HStack(spacing: 6) {
                    VibemuxGlassBadge(
                        authState.label,
                        icon: authState.systemImage,
                        tint: authState.tintColor
                    )
                    .accessibilityIdentifier("account.authState.\(account.id)")

                    VibemuxGlassBadge(
                        shortUUID,
                        icon: "lock.rectangle.stack"
                    )
                    .help("Isolated local browser profile UUID: \(authProfile.browserProfileUuid)")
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
        VibemuxGlassSection("Register CLI Profile", icon: "person.badge.plus") {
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
                    Text("Label")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassTextField("e.g. Claude Max Work", text: $label, compact: true)
                }
                GridRow {
                    Text("Profile Dir")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassTextField("Optional config directory", text: $profileDir, monospaced: true, compact: true)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        #endif
                }
                GridRow {
                    Text("Caps (5h / wk)")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    HStack(spacing: 8) {
                        VibemuxGlassTextField("5h cap", text: $cap5hText, monospaced: true, compact: true)
                        VibemuxGlassTextField("Weekly cap", text: $capWeeklyText, monospaced: true, compact: true)
                    }
                }
            }

            HStack(spacing: 8) {
                Spacer()
                Button("Cancel") {
                    withAnimation(VibemuxMotion.panelSpring) { showAddForm = false }
                }
                .vibemuxPillButton(compact: true)

                Button(isSubmitting ? "Registering…" : "Register") {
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
        VibemuxGlassSection("Per-Project Account Pinning", icon: "pin", card: false) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Optionally pin a project to a specific CLI profile. Falls back to the quota pool if disabled or in cooldown.")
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

                        VibemuxGlassCard(cornerRadius: 11, padding: 10) {
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(project.name)
                                        .font(.system(size: 12.5, weight: .semibold))
                                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                        .lineLimit(1)
                                    Text(project.defaultBranch)
                                        .font(.system(size: 10.5, design: .monospaced))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                        .lineLimit(1)
                                }

                                Spacer(minLength: 8)

                                if pinningProjectId == project.id {
                                    ProgressView().controlSize(.mini)
                                }

                                Picker("Pinned Account", selection: selectionBinding) {
                                    Text("Auto (Quota Pool)").tag("")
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
                        }
                    }
                }
            }
        }
    }

    private var emptyState: some View {
        VibemuxGlassCard(cornerRadius: 14, padding: 24) {
            VStack(spacing: 8) {
                Image(systemName: "gauge.with.dots.needle.67percent")
                    .font(.system(size: 24, weight: .light))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                Text("No quota profiles registered")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Text("Add official CLI profiles (Claude, Codex, Antigravity) to track 5h/weekly caps and automatic failover.")
                    .font(.system(size: 12))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity)
        }
    }
}
