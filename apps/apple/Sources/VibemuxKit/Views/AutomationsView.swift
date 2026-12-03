import SwiftUI

public struct AutomationsView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme
    @State private var showRegisterSheet = false

    public init(store: VibemuxStore) {
        self.store = store
    }

    private var selectedProjectId: String? {
        store.selectedAutomationsProjectId
    }

    private var selectedProject: ProjectRecord? {
        guard let pid = selectedProjectId else { return nil }
        return store.projects.first(where: { $0.id == pid })
    }

    private var response: AutomationsResponse? {
        store.currentAutomationsResponse()
    }

    public var body: some View {
        ZStack {
            VibemuxTheme.canvasBackground(for: colorScheme)
                .ignoresSafeArea()

            VStack(spacing: 0) {
                topProjectBar
                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
                mainContent
            }
        }
        .sheet(isPresented: $showRegisterSheet) {
            if let project = selectedProject {
                RegisterAutomationSheetView(
                    store: store,
                    project: project,
                    flows: response?.flows ?? []
                )
            }
        }
        .task(id: selectedProjectId) {
            if let pid = selectedProjectId, !pid.isEmpty {
                _ = await store.refreshAutomations(projectId: pid, silent: response != nil)
            }
        }
        .onAppear {
            if store.selectedAutomationsProjectId == nil,
               let fallback = store.selectedProject?.id ?? store.projects.first?.id
            {
                store.selectedAutomationsProjectId = fallback
            }
        }
    }

    // MARK: - Explicit Project Picker Header Bar

    private var topProjectBar: some View {
        HStack(spacing: 10) {
            HStack(spacing: 7) {
                Image(systemName: "folder")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                Text("Project")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                if store.projects.isEmpty {
                    Text("None")
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                } else {
                    Picker(
                        "Project",
                        selection: Binding(
                            get: { store.selectedAutomationsProjectId ?? "" },
                            set: { next in
                                guard !next.isEmpty else { return }
                                store.selectedAutomationsProjectId = next
                                Task { _ = await store.refreshAutomations(projectId: next, silent: false) }
                            }
                        )
                    ) {
                        if store.selectedAutomationsProjectId == nil {
                            Text("Select Project…").tag("")
                        }
                        ForEach(store.projects) { project in
                            Text(project.name).tag(project.id)
                        }
                    }
                    .labelsHidden()
                    #if os(macOS)
                    .pickerStyle(.menu)
                    .frame(maxWidth: 220)
                    #else
                    .pickerStyle(.menu)
                    #endif
                }
            }

            Spacer(minLength: 8)

            Button {
                PlatformHaptics.lightImpact()
                if let pid = selectedProjectId {
                    Task { _ = await store.refreshAutomations(projectId: pid, silent: false) }
                }
            } label: {
                if store.isLoadingAutomations {
                    ProgressView()
                        .controlSize(.mini)
                        .frame(width: 26, height: 26)
                } else {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .frame(width: 26, height: 26)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: Circle())
                }
            }
            .buttonStyle(.plain)
            .disabled(selectedProjectId == nil || store.isLoadingAutomations)
            .help("Refresh Automations")

            Button {
                PlatformHaptics.lightImpact()
                showRegisterSheet = true
            } label: {
                HStack(spacing: 5) {
                    Image(systemName: "plus")
                        .font(.system(size: 11, weight: .bold))
                    Text("Register Flow…")
                        .font(.system(size: 12, weight: .semibold))
                        .lineLimit(1)
                }
                .foregroundStyle(colorScheme == .dark ? VibemuxTheme.obsidianCanvas : Color.white)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(
                    (response?.smithers.available == true && selectedProject != nil)
                        ? (colorScheme == .dark ? VibemuxTheme.primaryInk(for: .dark) : VibemuxTheme.obsidianSurface)
                        : Color.primary.opacity(0.12),
                    in: Capsule()
                )
            }
            .buttonStyle(.plain)
            .disabled(selectedProject == nil || response?.smithers.available != true)
            .fixedSize()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.84))
    }

    // MARK: - Main Content

    @ViewBuilder
    private var mainContent: some View {
        if store.projects.isEmpty {
            ContentUnavailableView {
                Label("No Projects Registered", systemImage: "folder.badge.questionmark")
            } description: {
                Text("Register a workspace project first to inspect and manage local Smithers automations.")
            } actions: {
                Button {
                    store.activeSheet = .newProject
                } label: {
                    Label("Add Project", systemImage: "folder.badge.plus")
                }
                .vibemuxGlassButtonStyle(prominent: true)
            }
        } else if selectedProjectId == nil {
            ContentUnavailableView {
                Label("Select a Project", systemImage: "calendar.badge.clock")
            } description: {
                Text("Choose an explicit project above to inspect its Smithers schedules and flows.")
            }
        } else if store.isLoadingAutomations && response == nil {
            VStack(spacing: 12) {
                ProgressView()
                    .controlSize(.small)
                Text("Loading Smithers automations…")
                    .font(.system(size: 12.5))
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let error = store.automationsError, response == nil {
            ContentUnavailableView {
                Label("Automations Unavailable", systemImage: "exclamationmark.triangle")
            } description: {
                Text(error)
            } actions: {
                Button("Retry") {
                    if let pid = selectedProjectId {
                        Task { _ = await store.refreshAutomations(projectId: pid, silent: false) }
                    }
                }
                .vibemuxGlassButtonStyle(prominent: false)
            }
        } else if let res = response {
            if !res.smithers.available {
                smithersUnavailableView(res.smithers)
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        smithersStatusBanner(res)

                        if res.triggers.isEmpty {
                            emptySchedulesCard(res)
                        } else {
                            ForEach(res.triggers) { trigger in
                                triggerCard(trigger, projectId: res.projectId, schedulerRunning: res.schedulerRunning)
                            }
                        }
                    }
                    .padding(.horizontal, 18)
                    .padding(.vertical, 16)
                    .frame(maxWidth: 880, alignment: .leading)
                    .frame(maxWidth: .infinity, alignment: .center)
                }
                .refreshable {
                    if let pid = selectedProjectId {
                        _ = await store.refreshAutomations(projectId: pid, silent: false)
                    }
                }
            }
        } else {
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    // MARK: - Honest Smithers Backend Status & Offline/Not-Installed State

    private func smithersUnavailableView(_ status: SmithersStatusInfo) -> some View {
        let title = status.isIncompatible
            ? "Smithers CLI Incompatible"
            : "Smithers Not Installed"
        let fallbackDescription = status.isIncompatible
            ? "The local smthrs binary does not support trigger schedules. Upgrade smthrs on the daemon host."
            : "Install Smithers (smthrs) on the daemon host to schedule and run local project flows."

        return ContentUnavailableView {
            Label(title, systemImage: "calendar.badge.exclamationmark")
        } description: {
            VStack(spacing: 6) {
                Text(status.reason?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false ? status.reason! : fallbackDescription)
                if let version = status.version, !version.isEmpty {
                    Text("Detected: \(version)")
                        .font(.caption.monospaced())
                        .foregroundStyle(.tertiary)
                }
            }
        } actions: {
            Button("Check Again") {
                if let pid = selectedProjectId {
                    Task { _ = await store.refreshAutomations(projectId: pid, silent: false) }
                }
            }
            .vibemuxGlassButtonStyle(prominent: false)
        }
    }

    private func smithersStatusBanner(_ res: AutomationsResponse) -> some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Circle()
                    .fill(res.schedulerRunning ? VibemuxTheme.emerald : VibemuxTheme.amber)
                    .frame(width: 7, height: 7)

                Text(res.schedulerRunning ? "Scheduler Running" : "Scheduler Stopped")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))

                Text("·")
                    .foregroundStyle(.tertiary)

                Text(res.smithers.versionBadgeLabel)
                    .font(.system(size: 11, weight: .medium, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                if let tick = res.schedulerLastTickAt, tick > 0 {
                    Text("·")
                        .foregroundStyle(.tertiary)
                    Text("Tick \(VibemuxFormat.relativeTime(fromEpochMs: tick))")
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                }

                Spacer(minLength: 4)

                if res.pendingApprovalsCount > 0 {
                    HStack(spacing: 4) {
                        Circle()
                            .fill(VibemuxTheme.amber)
                            .frame(width: 5.5, height: 5.5)
                        Text("\(res.pendingApprovalsCount) waiting approval")
                            .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.amber)
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(VibemuxTheme.amber.opacity(0.14), in: Capsule())
                }
            }

            if !res.schedulerRunning {
                Text("Runs queue durably until smthrs triggers serve is started")
                    .font(.system(size: 11.5))
                    .foregroundStyle(VibemuxTheme.amber)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(shape.fill(VibemuxTheme.cardSurface(for: colorScheme)))
        .overlay(
            shape.strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
        )
    }

    private func emptySchedulesCard(_ res: AutomationsResponse) -> some View {
        let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
        return VStack(spacing: 10) {
            Image(systemName: "calendar.badge.clock")
                .font(.system(size: 24, weight: .light))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

            Text("No Scheduled Flows Yet")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))

            Text(
                res.flows.isEmpty
                    ? "Register a Smithers flow schedule (paused by default) for \(selectedProject?.name ?? res.projectId)."
                    : "\(res.flows.count) flow\(res.flows.count == 1 ? "" : "s") discovered in this project. Register one to schedule or trigger on demand."
            )
            .font(.system(size: 12))
            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            .multilineTextAlignment(.center)
            .frame(maxWidth: 380)

            Button {
                PlatformHaptics.lightImpact()
                showRegisterSheet = true
            } label: {
                Label("Register Flow…", systemImage: "plus")
                    .font(.system(size: 12.5, weight: .semibold))
            }
            .vibemuxGlassButtonStyle(prominent: true)
            .padding(.top, 4)
        }
        .padding(.vertical, 32)
        .padding(.horizontal, 20)
        .frame(maxWidth: .infinity)
        .background(shape.fill(VibemuxTheme.cardSurface(for: colorScheme)))
        .overlay(
            shape.strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
        )
    }

    // MARK: - Schedule Trigger Card

    private func triggerCard(
        _ trigger: AutomationTriggerRecord,
        projectId: String,
        schedulerRunning: Bool
    ) -> some View {
        let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
        let isBusy = store.isMutatingAutomationId == trigger.id
        let hasPendingRetry = store.automationRunNowTracker.hasPendingRetry(projectId: projectId, triggerId: trigger.id)

        return VStack(alignment: .leading, spacing: 10) {
            // Header: Trigger ID + Status + Queued badge
            HStack(alignment: .center, spacing: 8) {
                Circle()
                    .fill(trigger.enabled ? VibemuxTheme.emerald : VibemuxTheme.slate)
                    .frame(width: 7, height: 7)

                Text(trigger.id)
                    .font(.system(size: 14, weight: .semibold, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
                    .truncationMode(.tail)

                Text(trigger.enabled ? "Enabled" : "Paused")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(trigger.enabled ? VibemuxTheme.emerald : VibemuxTheme.secondaryInk(for: colorScheme))
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(
                        (trigger.enabled ? VibemuxTheme.emerald : VibemuxTheme.slate).opacity(0.14),
                        in: Capsule()
                    )
                    .fixedSize()

                if trigger.isQueued {
                    HStack(spacing: 4) {
                        Circle()
                            .fill(VibemuxTheme.amber)
                            .frame(width: 5, height: 5)
                        Text(schedulerRunning ? "Queued" : "Queued (stopped)")
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.amber)
                    }
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(VibemuxTheme.amber.opacity(0.15), in: Capsule())
                    .fixedSize()
                }

                Spacer(minLength: 4)

                // Actions: Run Now + Pause/Resume
                Button {
                    PlatformHaptics.lightImpact()
                    Task { _ = await store.fireAutomation(projectId: projectId, id: trigger.id) }
                } label: {
                    HStack(spacing: 4) {
                        if isBusy && store.automationRunNowTracker.isInFlight(projectId: projectId, triggerId: trigger.id) {
                            ProgressView().controlSize(.mini)
                        } else {
                            Image(systemName: "play.fill")
                                .font(.system(size: 9.5, weight: .bold))
                        }
                        Text(hasPendingRetry ? "Retry Run" : "Run Now")
                            .font(.system(size: 11.5, weight: .semibold))
                            .lineLimit(1)
                    }
                    .foregroundStyle(colorScheme == .dark ? VibemuxTheme.obsidianCanvas : Color.white)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(
                        colorScheme == .dark ? VibemuxTheme.primaryInk(for: .dark) : VibemuxTheme.obsidianSurface,
                        in: Capsule()
                    )
                }
                .buttonStyle(.plain)
                .disabled(isBusy)
                .fixedSize()

                Button {
                    PlatformHaptics.lightImpact()
                    Task {
                        if trigger.enabled {
                            _ = await store.pauseAutomation(projectId: projectId, id: trigger.id)
                        } else {
                            _ = await store.resumeAutomation(projectId: projectId, id: trigger.id)
                        }
                    }
                } label: {
                    Text(trigger.enabled ? "Pause" : "Resume")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                        .overlay(
                            Capsule()
                                .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                        )
                }
                .buttonStyle(.plain)
                .disabled(isBusy)
                .fixedSize()
            }

            // Flow + Cron + Timezone metadata line
            HStack(spacing: 6) {
                Label(trigger.flowId, systemImage: "point.3.connected.trianglepath.dotted")
                    .font(.system(size: 11.5, weight: .medium, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(1)
                    .truncationMode(.middle)

                Text("·")
                    .foregroundStyle(.tertiary)

                Text(trigger.cron)
                    .font(.system(size: 11.5, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme).opacity(0.86))
                    .fixedSize()

                Text("·")
                    .foregroundStyle(.tertiary)

                Text(trigger.timezone)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    .lineLimit(1)
            }

            // Next run + Last run + Approval / Budget badges
            HStack(spacing: 12) {
                if let nextRun = trigger.nextRunAt, nextRun > 0 {
                    HStack(spacing: 4) {
                        Text("Next")
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        Text(Self.formatScheduledTimestamp(nextRun, timezoneId: trigger.timezone))
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                }

                if let last = trigger.lastFire {
                    let outcomeColor = Self.outcomeColor(for: last.status)
                    HStack(spacing: 5) {
                        Text("Last")
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        Circle()
                            .fill(outcomeColor)
                            .frame(width: 5.5, height: 5.5)
                        Text(last.status)
                            .font(.system(size: 11, weight: .medium, design: .monospaced))
                            .foregroundStyle(outcomeColor)
                        if let ts = last.effectiveTimestampMs, ts > 0 {
                            Text(VibemuxFormat.relativeTime(fromEpochMs: ts))
                                .font(.system(size: 10.5))
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        }
                    }
                }

                Spacer(minLength: 4)
            }

            if let approvalStatus = trigger.approvalStatus?.trimmingCharacters(in: .whitespacesAndNewlines),
               !approvalStatus.isEmpty,
               approvalStatus.lowercased() != "none"
            {
                let isWaiting = trigger.isWaitingApproval
                let isDenied = approvalStatus.lowercased().contains("reject") || approvalStatus.lowercased().contains("den")
                let badgeColor: Color = isDenied ? VibemuxTheme.rose : (isWaiting ? VibemuxTheme.amber : VibemuxTheme.slate)

                HStack(spacing: 7) {
                    Image(systemName: isWaiting ? "hand.raised.fill" : (isDenied ? "xmark.shield.fill" : "checkmark.shield"))
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(badgeColor)

                    Text(approvalStatus)
                        .font(.system(size: 11, weight: .semibold, design: .monospaced))
                        .foregroundStyle(badgeColor)

                    if let summary = trigger.approvalSummary?.trimmingCharacters(in: .whitespacesAndNewlines), !summary.isEmpty {
                        Text("·")
                            .foregroundStyle(.tertiary)
                        Text(summary)
                            .font(.system(size: 11))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(2)
                    }

                    Spacer(minLength: 4)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(badgeColor.opacity(0.10), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            }
        }
        .padding(.horizontal, 15)
        .padding(.vertical, 13)
        .background(shape.fill(VibemuxTheme.cardSurface(for: colorScheme)))
        .overlay(
            shape.strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 0.9)
        )
    }

    private static func outcomeColor(for status: String) -> Color {
        let lower = status.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if lower.contains("succeed") || lower.contains("pass") || lower == "ok" || lower == "completed" {
            return VibemuxTheme.emerald
        }
        if lower.contains("fail") || lower.contains("error") || lower.contains("reject") {
            return VibemuxTheme.rose
        }
        if lower.contains("wait") || lower.contains("queue") || lower.contains("pending") || lower.contains("approval") {
            return VibemuxTheme.amber
        }
        return VibemuxTheme.slate
    }

    private static func formatScheduledTimestamp(_ epochMs: Double, timezoneId: String) -> String {
        let date = Date(timeIntervalSince1970: epochMs / 1000.0)
        let fmt = DateFormatter()
        fmt.dateStyle = .short
        fmt.timeStyle = .short
        if let tz = TimeZone(identifier: timezoneId) {
            fmt.timeZone = tz
        }
        return fmt.string(from: date)
    }
}

// MARK: - Register Flow Sheet (Paused by Default: enabled = false)

private struct RegisterAutomationSheetView: View {
    @Bindable var store: VibemuxStore
    let project: ProjectRecord
    let flows: [AutomationFlowOption]
    @Environment(\.dismiss) private var dismiss

    @State private var selectedFlowId: String = ""
    @State private var useManualFlowId = false
    @State private var manualFlowId = ""
    @State private var triggerId = ""
    @State private var cron = "0 9 * * *"
    @State private var timezone = TimeZone.current.identifier
    @State private var overlap = "skip"
    @State private var catchUp = "none"
    @State private var maxCatchUpText = ""
    @State private var enabled = false

    private let cronPresets: [(label: String, expr: String)] = [
        ("Every 15m", "*/15 * * * *"),
        ("Hourly", "0 * * * *"),
        ("Daily 9am", "0 9 * * *"),
        ("Weekdays 9am", "0 9 * * 1-5"),
    ]

    private var resolvedFlowId: String {
        let raw = (useManualFlowId || flows.isEmpty) ? manualFlowId : selectedFlowId
        return raw.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var canSubmit: Bool {
        !triggerId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !resolvedFlowId.isEmpty
            && !cron.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !store.isRegisteringAutomation
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Target Project") {
                    LabeledContent("Project", value: project.name)
                    LabeledContent("Root", value: project.rootPath)
                }

                Section("Flow") {
                    if !flows.isEmpty {
                        Picker("Discovered Flow", selection: $selectedFlowId) {
                            ForEach(flows) { flow in
                                Text(flow.displayName).tag(flow.id)
                            }
                        }
                        .disabled(useManualFlowId)

                        Toggle("Enter Flow ID manually", isOn: $useManualFlowId)
                    }

                    if useManualFlowId || flows.isEmpty {
                        TextField("Flow ID (e.g. nightly-check)", text: $manualFlowId)
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            #endif
                    }

                    TextField("Trigger ID (e.g. nightly-check-9am)", text: $triggerId)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        #endif
                }

                Section("Schedule") {
                    TextField("Cron Expression", text: $cron)
                        .font(.system(.body, design: .monospaced))
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        #endif

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(cronPresets, id: \.expr) { preset in
                                Button(preset.label) {
                                    cron = preset.expr
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                            }
                        }
                    }

                    TextField("IANA Timezone", text: $timezone)
                        .font(.system(.body, design: .monospaced))
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        #endif
                }

                Section("Execution Policy") {
                    Picker("Overlap", selection: $overlap) {
                        Text("Skip").tag("skip")
                        Text("Queue").tag("queue")
                        Text("Allow").tag("allow")
                    }

                    Picker("Catch-Up", selection: $catchUp) {
                        Text("None").tag("none")
                        Text("Latest").tag("latest")
                        Text("All").tag("all")
                    }

                    if catchUp != "none" {
                        TextField("Max Catch-Up (optional)", text: $maxCatchUpText)
                            #if os(iOS)
                            .keyboardType(.numberPad)
                            #endif
                    }

                    Toggle("Enable schedule immediately", isOn: $enabled)

                    Text(
                        enabled
                            ? "Warning: Schedule will become active immediately when smthrs triggers serve is running."
                            : "Starts paused by default. You can inspect or trigger Run Now before enabling."
                    )
                    .font(.caption)
                    .foregroundStyle(enabled ? VibemuxTheme.amber : .secondary)
                }
            }
            .formStyle(.grouped)
            .navigationTitle("Register Flow")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        Task {
                            let parsedMaxCatchUp = Int(maxCatchUpText.trimmingCharacters(in: .whitespacesAndNewlines))
                            let ok = await store.registerAutomation(
                                projectId: project.id,
                                id: triggerId,
                                flowId: resolvedFlowId,
                                cron: cron,
                                timezone: timezone,
                                overlap: overlap,
                                catchUp: catchUp,
                                maxCatchUp: parsedMaxCatchUp,
                                enabled: enabled
                            )
                            if ok {
                                dismiss()
                            }
                        }
                    } label: {
                        if store.isRegisteringAutomation {
                            ProgressView().controlSize(.small)
                        } else {
                            Text("Register")
                        }
                    }
                    .disabled(!canSubmit)
                }
            }
            #if os(macOS)
            .frame(minWidth: 460, minHeight: 500)
            #endif
            .onAppear {
                if selectedFlowId.isEmpty, let first = flows.first {
                    selectedFlowId = first.id
                    if triggerId.isEmpty {
                        triggerId = "\(first.id)-schedule"
                    }
                }
            }
        }
    }
}
