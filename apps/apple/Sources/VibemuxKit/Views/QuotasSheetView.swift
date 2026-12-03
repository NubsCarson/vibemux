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
            sheetHeader(title: "Quotas & Failover", subtitle: "Official CLI profile pools & 5h / weekly caps") {
                Button {
                    withAnimation(.easeInOut(duration: 0.16)) { showAddForm.toggle() }
                } label: {
                    Label(showAddForm ? "Close" : "Add", systemImage: showAddForm ? "xmark" : "plus")
                        .font(.system(size: 11.5, weight: .medium))
                        .lineLimit(1)
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .fixedSize()
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let policy = store.snapshot?.quotaPolicy {
                        policyCard(policy)
                    }

                    if showAddForm {
                        addAccountDisclosure
                    }

                    if store.accounts.isEmpty {
                        emptyState
                    } else {
                        VStack(spacing: 8) {
                            ForEach(store.accounts) { account in
                                accountRow(account)
                            }
                        }
                    }

                    if !store.projects.isEmpty {
                        projectAccountPinningSection
                    }
                }
                .padding(14)
            }
        }
        #if os(macOS)
        .frame(width: isPopover ? 480 : 560, height: isPopover ? 450 : 500)
        #else
        .navigationTitle("Quotas & Failover")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button(showAddForm ? "Close" : "Add") {
                    withAnimation(.easeInOut(duration: 0.16)) { showAddForm.toggle() }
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
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Cross-Provider Failover")
                        .font(.system(size: 13, weight: .medium))
                    Text("Allow switching between Claude, Codex, and Antigravity when all same-provider accounts hit cooldown.")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 12)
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
                }
                .padding(.top, 2)
            }

            HStack(spacing: 14) {
                Text("Failovers: \(policy.failoverCount)")
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(.secondary)
                if !policy.activeAccountId.isEmpty {
                    Text("Active: \(policy.activeAccountId)")
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(12)
        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private func accountRow(_ account: AccountRecord) -> some View {
        let inCooldown = account.isInCooldown()
        let remainingSec = account.remainingCooldownSeconds()
        let authProfile = store.resolvedAccountAuthProfile(for: account)
        let authState = authProfile.authState
        let shortUUID = authProfile.shortProfileUUID

        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Circle()
                    .fill(inCooldown ? VibemuxTheme.amber : (account.active ? VibemuxTheme.emerald : VibemuxTheme.slate))
                    .frame(width: 7, height: 7)

                Text(account.label.isEmpty ? account.id : account.label)
                    .font(.system(size: 13, weight: .semibold))
                    .lineLimit(1)
                    .truncationMode(.tail)

                Text(account.provider.cliLabel)
                    .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                    .fixedSize()

                if account.active {
                    Text("ACTIVE")
                        .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.emerald)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(VibemuxTheme.emerald.opacity(0.14), in: Capsule())
                        .fixedSize()
                }

                Spacer(minLength: 6)

                if inCooldown {
                    Text("Cooldown \(remainingSec)s")
                        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.amber)
                        .fixedSize()
                } else {
                    Button("Rate-Limit 60s") {
                        Task { await store.markAccountRateLimited(account.id, cooldownSeconds: 60, window: .fiveHour) }
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.mini)
                    .fixedSize()
                }
            }

            // Live auth status badge + isolated browser profile UUID pill + crisp Re-Auth trigger
            HStack(spacing: 6) {
                HStack(spacing: 4) {
                    Image(systemName: authState.systemImage)
                        .font(.system(size: 9.5, weight: .semibold))
                    Text(authState.label)
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                }
                .foregroundStyle(authState.tintColor)
                .padding(.horizontal, 7)
                .padding(.vertical, 2.5)
                .background(authState.tintColor.opacity(0.14), in: Capsule())
                .fixedSize()
                .accessibilityIdentifier("account.authState.\(account.id)")

                HStack(spacing: 4) {
                    Image(systemName: "lock.rectangle.stack")
                        .font(.system(size: 9))
                    Text(shortUUID)
                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                }
                .foregroundStyle(.secondary)
                .padding(.horizontal, 7)
                .padding(.vertical, 2.5)
                .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                .fixedSize()
                .help("Isolated local browser profile UUID: \(authProfile.browserProfileUuid)")
                .accessibilityIdentifier("account.profileUuid.\(account.id)")

                Spacer(minLength: 6)

                Button {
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
                } label: {
                    Label("Re-Auth", systemImage: "person.badge.key")
                        .font(.system(size: 10.5, weight: .medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.mini)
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
        .padding(12)
        .background(VibemuxTheme.elevatedSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
        )
    }

    private func quotaBar(title: String, fraction: Double, detail: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                Text(title)
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                Spacer(minLength: 4)
                Text(detail)
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(.secondary)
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
            .frame(height: 4)
        }
    }

    private var addAccountDisclosure: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Register CLI Profile")
                .font(.system(size: 12.5, weight: .semibold))

            Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 8) {
                GridRow {
                    Text("ID").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField("e.g. claude-work", text: $accountId)
                        .textFieldStyle(.roundedBorder)
                }
                GridRow {
                    Text("Provider").font(.system(size: 12)).foregroundStyle(.secondary)
                    Picker("Provider", selection: $provider) {
                        ForEach(ProviderId.allCases) { p in
                            Text("\(p.cliLabel) (\(p.displayName))").tag(p)
                        }
                    }
                    .labelsHidden()
                }
                GridRow {
                    Text("Label").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField("e.g. Claude Max Work", text: $label)
                        .textFieldStyle(.roundedBorder)
                }
                GridRow {
                    Text("Profile Dir").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField("Optional config directory", text: $profileDir)
                        .textFieldStyle(.roundedBorder)
                }
                GridRow {
                    Text("Caps (5h / wk)").font(.system(size: 12)).foregroundStyle(.secondary)
                    HStack(spacing: 8) {
                        TextField("5h cap", text: $cap5hText)
                            .textFieldStyle(.roundedBorder)
                        TextField("Weekly cap", text: $capWeeklyText)
                            .textFieldStyle(.roundedBorder)
                    }
                }
            }

            HStack {
                Spacer()
                Button("Cancel") { showAddForm = false }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                Button("Register") {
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
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .disabled(accountId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || isSubmitting)
            }
        }
        .padding(12)
        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private var projectAccountPinningSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text("PER-PROJECT ACCOUNT PINNING")
                    .font(.system(size: 10.5, weight: .semibold))
                    .tracking(0.5)
                    .foregroundStyle(.secondary)
                Text("Optionally pin a project to a specific CLI profile. Falls back to the quota pool if disabled or in cooldown.")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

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
                        VStack(alignment: .leading, spacing: 2) {
                            Text(project.name)
                                .font(.system(size: 12.5, weight: .semibold))
                                .lineLimit(1)
                            Text(project.defaultBranch)
                                .font(.system(size: 10.5, design: .monospaced))
                                .foregroundStyle(.secondary)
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
                    .padding(.horizontal, 11)
                    .padding(.vertical, 8)
                    .background(VibemuxTheme.elevatedSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 9, style: .continuous)
                            .stroke(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                    )
                }
            }
        }
        .padding(.top, 4)
    }

    private var emptyState: some View {
        VStack(spacing: 8) {
            Text("No quota profiles registered")
                .font(.system(size: 13, weight: .medium))
            Text("Add official CLI profiles (Claude, Codex, Antigravity) to track 5h/weekly caps and automatic failover.")
                .font(.system(size: 12))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 28)
    }

    private func sheetHeader<Trailing: View>(
        title: String,
        subtitle: String,
        @ViewBuilder trailing: () -> Trailing
    ) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 15, weight: .semibold))
                Text(subtitle).font(.system(size: 11.5)).foregroundStyle(.secondary)
            }
            Spacer()
            trailing()
            if !isPopover {
                Button {
                    dismiss()
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
    }
}
