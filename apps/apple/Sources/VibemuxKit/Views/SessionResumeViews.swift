import SwiftUI

// MARK: - Inline OSC 7577 Program Resume Strip (WorkspaceCanvasView)

public struct SessionResumeStatusStrip: View {
    @Bindable var store: VibemuxStore
    public let sessionId: String
    @Environment(\.colorScheme) private var colorScheme

    public init(store: VibemuxStore, sessionId: String) {
        self.store = store
        self.sessionId = sessionId
    }

    public var body: some View {
        if let status = store.resumeStatus(for: sessionId), let record = status.record {
            let trusted = status.trustEvaluation?.trusted == true
            let isExecuting = store.isExecutingResumeSessionIds.contains(sessionId)

            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Image(systemName: trusted ? "arrow.clockwise.circle.fill" : "shield.lefthalf.filled.badge.checkmark")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(trusted ? VibemuxTheme.emerald : VibemuxTheme.amber)

                    VStack(alignment: .leading, spacing: 1.5) {
                        HStack(spacing: 6) {
                            Text("OSC 7577 Resume")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            VibemuxGlassBadge(
                                trusted ? (status.trustEvaluation?.ruleName ?? "Trusted") : "Blocked",
                                tint: trusted ? VibemuxTheme.emerald : VibemuxTheme.amber,
                                monospaced: true
                            )
                        }
                        Text(record.safeDisplayCommand)
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }

                    Spacer(minLength: 6)

                    if trusted {
                        VibemuxGlassButton(
                            isExecuting ? "Resuming…" : "Resume",
                            systemImage: "play.fill",
                            prominent: true,
                            compact: true,
                            tint: VibemuxTheme.emerald
                        ) {
                            PlatformHaptics.lightImpact()
                            Task { _ = await store.executeSessionResume(sessionId: sessionId) }
                        }
                        .disabled(isExecuting)
                        .fixedSize()
                    } else {
                        VibemuxGlassButton("Review Policy", compact: true) {
                            store.activeSheet = .sessionResume(sessionId: sessionId)
                        }
                        .fixedSize()
                    }

                    VibemuxGlassIconButton(
                        systemImage: "info.circle",
                        size: 24,
                        iconSize: 11,
                        accessibilityLabel: "Inspect Resume Record"
                    ) {
                        store.activeSheet = .sessionResume(sessionId: sessionId)
                    }
                    .help("Inspect OSC 7577 resume record & trust policy")

                    VibemuxGlassIconButton(
                        systemImage: "xmark",
                        size: 24,
                        iconSize: 9.5,
                        accessibilityLabel: "Clear Resume Record"
                    ) {
                        Task { _ = await store.clearSessionResume(sessionId: sessionId) }
                    }
                    .help("Clear stored OSC 7577 resume record")
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 7)
                .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.90))

                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            }
        }
    }
}

// MARK: - OSC 7577 Program Resume Inspector & Policy Sheet

public struct SessionResumeSheetView: View {
    @Bindable var store: VibemuxStore
    public let sessionId: String
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss

    public init(store: VibemuxStore, sessionId: String) {
        self.store = store
        self.sessionId = sessionId
    }

    private var status: SessionResumeStatusResponse? {
        store.resumeStatus(for: sessionId)
    }

    private var isLoading: Bool {
        store.isLoadingResumeStatusSessionIds.contains(sessionId)
    }

    private var isExecuting: Bool {
        store.isExecutingResumeSessionIds.contains(sessionId)
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            VibemuxSheetHeader(
                "Program Resume (OSC 7577)",
                subtitle: sessionId,
                trailing: {
                    VibemuxGlassIconButton(
                        systemImage: "arrow.clockwise",
                        size: 26,
                        iconSize: 11,
                        accessibilityLabel: "Refresh Resume Status"
                    ) {
                        Task {
                            _ = await store.refreshSessionResumeStatus(sessionId: sessionId, silent: false)
                            _ = await store.refreshResumeTrustPolicy(silent: true)
                        }
                    }
                    .disabled(isLoading)
                }
            )
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    sessionRecordSection
                    ResumeTrustPolicySection(store: store)
                }
                .padding(16)
            }
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(width: 560, height: 580)
        #else
        .navigationTitle("Program Resume")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") { dismiss() }
            }
        }
        #endif
        .task {
            _ = await store.refreshSessionResumeStatus(sessionId: sessionId, silent: true)
            _ = await store.refreshResumeTrustPolicy(silent: true)
        }
    }

    private var sessionRecordSection: some View {
        VibemuxGlassSection("Session Resume Record", icon: "arrow.clockwise.circle") {
            if isLoading && status == nil {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.mini)
                    Text("Loading OSC 7577 status…")
                        .font(.system(size: 12))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
            } else if let status {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 8) {
                        Circle()
                            .fill(status.tokenActive ? VibemuxTheme.emerald : VibemuxTheme.slate)
                            .frame(width: 7, height: 7)
                        Text(status.tokenActive ? "Session HMAC Token Active" : "Session Token Inactive")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        Spacer()
                        if let redacted = status.tokenRedacted, !redacted.isEmpty {
                            VibemuxGlassBadge(redacted, monospaced: true)
                        }
                    }

                    if let record = status.record {
                        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                        VStack(alignment: .leading, spacing: 6) {
                            Text("REPORTED COMMAND")
                                .font(.system(size: 9.5, weight: .semibold))
                                .tracking(0.5)
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))

                            Text(record.safeDisplayCommand)
                                .font(.system(size: 12, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                .textSelection(.enabled)
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(
                                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                                        .fill(VibemuxTheme.terminalSurface(for: colorScheme))
                                )

                            HStack(spacing: 12) {
                                Label("PID \(record.pid)", systemImage: "cpu")
                                if let cwd = record.cwd, !cwd.isEmpty {
                                    Label(cwd, systemImage: "folder")
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                }
                            }
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        }

                        if let eval = status.trustEvaluation {
                            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                            HStack(alignment: .top, spacing: 8) {
                                Image(systemName: eval.trusted ? "checkmark.shield.fill" : "exclamationmark.shield.fill")
                                    .font(.system(size: 13))
                                    .foregroundStyle(eval.trusted ? VibemuxTheme.emerald : VibemuxTheme.amber)
                                VStack(alignment: .leading, spacing: 3) {
                                    HStack(spacing: 6) {
                                        Text(eval.trusted ? "Trusted for Execution" : "Blocked by Trust Policy")
                                            .font(.system(size: 12, weight: .semibold))
                                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                        if let rule = eval.ruleName, !rule.isEmpty {
                                            VibemuxGlassBadge(rule, tint: eval.trusted ? VibemuxTheme.emerald : nil)
                                        }
                                    }
                                    Text(eval.humanReason)
                                        .font(.system(size: 11.5))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                }
                                Spacer()
                            }
                        }

                        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                        HStack(spacing: 8) {
                            VibemuxGlassButton(
                                isExecuting ? "Executing Resume…" : "Execute Resume",
                                systemImage: "play.fill",
                                prominent: true,
                                compact: true,
                                tint: VibemuxTheme.emerald
                            ) {
                                Task { _ = await store.executeSessionResume(sessionId: sessionId) }
                            }
                            .disabled(!status.canExecuteResume || isExecuting)

                            VibemuxGlassButton(
                                "Clear Record",
                                systemImage: "trash",
                                destructive: true,
                                compact: true
                            ) {
                                Task { _ = await store.clearSessionResume(sessionId: sessionId) }
                            }
                            .disabled(isExecuting)

                            Spacer()
                        }
                    } else {
                        Text("No OSC 7577 resume record has been reported by a running CLI inside this session yet.")
                            .font(.system(size: 12))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .padding(.top, 2)
                    }
                }
            } else {
                Text("Unable to load resume status for this session.")
                    .font(.system(size: 12))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            }
        }
    }
}

// MARK: - Reusable OSC 7577 Trust Rules Policy Section (Settings + SessionResumeSheet)

public struct ResumeTrustPolicySection: View {
    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme
    @State private var newTrustedDir = ""

    public init(store: VibemuxStore) {
        self.store = store
    }

    public var body: some View {
        let policy = store.resumeTrustPolicy ?? ResumeTrustPolicy()
        let modeBinding = Binding<ResumeTrustMode>(
            get: { policy.trustMode },
            set: { next in
                guard next != policy.trustMode else { return }
                Task { _ = await store.updateResumeTrustPolicy(trustMode: next) }
            }
        )
        let defaultsBinding = Binding<Bool>(
            get: { policy.defaultsEnabled },
            set: { next in
                Task { _ = await store.updateResumeTrustPolicy(defaultsEnabled: next) }
            }
        )
        let elevatedBinding = Binding<Bool>(
            get: { policy.allowElevatedOptIn },
            set: { next in
                Task { _ = await store.updateResumeTrustPolicy(allowElevatedOptIn: next) }
            }
        )

        VibemuxGlassSection("OSC 7577 Resume Trust Policy", icon: "checkmark.shield") {
            VStack(alignment: .leading, spacing: 11) {
                HStack(spacing: 10) {
                    Text("Trust Mode")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Spacer(minLength: 8)
                    VibemuxGlassSegmentedControl(
                        options: ResumeTrustMode.allCases,
                        selection: modeBinding,
                        size: .compact
                    ) { $0.displayName }
                    .disabled(store.isSavingResumeTrustPolicy)
                }

                Text(policy.trustMode.summary)
                    .font(.system(size: 11))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                Toggle("Enable built-in agent rules (claude, codex)", isOn: defaultsBinding)
                    .font(.system(size: 12))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .disabled(store.isSavingResumeTrustPolicy)

                Toggle("Allow elevated-process opt-in", isOn: elevatedBinding)
                    .font(.system(size: 12))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .disabled(store.isSavingResumeTrustPolicy)

                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                VStack(alignment: .leading, spacing: 6) {
                    Text("TRUSTED DIRECTORIES (\(policy.trustedDirs.count))")
                        .font(.system(size: 9.5, weight: .semibold))
                        .tracking(0.5)
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))

                    if policy.trustedDirs.isEmpty {
                        Text("No extra trusted directories (registered workspaces are automatically allowed in Allow Dir mode).")
                            .font(.system(size: 11))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    } else {
                        ForEach(policy.trustedDirs, id: \.self) { dir in
                            HStack(spacing: 8) {
                                Image(systemName: "folder")
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                Text(dir)
                                    .font(.system(size: 11, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                                Spacer()
                                Button {
                                    let updated = policy.trustedDirs.filter { $0 != dir }
                                    Task { _ = await store.updateResumeTrustPolicy(trustedDirs: updated) }
                                } label: {
                                    Image(systemName: "minus.circle")
                                        .font(.system(size: 11.5))
                                        .foregroundStyle(VibemuxTheme.rose)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    HStack(spacing: 6) {
                        TextField("/path/to/trusted/workspace", text: $newTrustedDir)
                            .textFieldStyle(.plain)
                            .font(.system(size: 11.5, design: .monospaced))
                            .padding(.horizontal, 9)
                            .padding(.vertical, 5)
                            .background(
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .fill(VibemuxTheme.fieldSurface(for: colorScheme))
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                            )
                        VibemuxGlassButton("Add", compact: true) {
                            let trimmed = newTrustedDir.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !trimmed.isEmpty else { return }
                            var next = policy.trustedDirs
                            if !next.contains(trimmed) {
                                next.append(trimmed)
                            }
                            newTrustedDir = ""
                            Task { _ = await store.updateResumeTrustPolicy(trustedDirs: next) }
                        }
                        .disabled(newTrustedDir.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || store.isSavingResumeTrustPolicy)
                    }
                }

                if !policy.rules.isEmpty {
                    Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                    VStack(alignment: .leading, spacing: 5) {
                        Text("PROGRAM RULES (\(policy.rules.count))")
                            .font(.system(size: 9.5, weight: .semibold))
                            .tracking(0.5)
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))

                        ForEach(policy.rules.keys.sorted(), id: \.self) { name in
                            if let rule = policy.rules[name] {
                                HStack(spacing: 8) {
                                    Text(name)
                                        .font(.system(size: 11.5, weight: .semibold, design: .monospaced))
                                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    Text(rule.resumeArgs.joined(separator: " "))
                                        .font(.system(size: 10.5, design: .monospaced))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                        .lineLimit(1)
                                    Spacer()
                                    VibemuxGlassBadge(
                                        rule.enabled ? "Enabled" : "Off",
                                        tint: rule.enabled ? VibemuxTheme.emerald : nil
                                    )
                                }
                            }
                        }
                    }
                }
            }
        } trailing: {
            if store.isLoadingResumeTrustPolicy || store.isSavingResumeTrustPolicy {
                ProgressView().controlSize(.mini)
            }
        }
        .task {
            if store.resumeTrustPolicy == nil && store.connectionState.isOnline {
                _ = await store.refreshResumeTrustPolicy(silent: true)
            }
        }
    }
}
