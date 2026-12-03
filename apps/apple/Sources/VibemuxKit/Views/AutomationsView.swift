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

                #if os(macOS)
                Text("Project")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                #endif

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
                    .lineLimit(1)
                    .accessibilityIdentifier("automation.project")
                    #if os(macOS)
                    .pickerStyle(.menu)
                    .frame(maxWidth: 220)
                    #else
                    .pickerStyle(.menu)
                    #endif
                }
            }

            .layoutPriority(1)
            Spacer(minLength: 4)

            LiquidGlassGroup(spacing: 8) {
                HStack(spacing: 8) {
                    if store.isLoadingAutomations {
                        ProgressView()
                            .controlSize(.mini)
                            .frame(width: 26, height: 26)
                    } else {
                        VibemuxGlassIconButton(
                            systemImage: "arrow.clockwise",
                            size: 26,
                            iconSize: 11.5,
                            accessibilityLabel: "Refresh Automations"
                        ) {
                            if let pid = selectedProjectId {
                                Task { _ = await store.refreshAutomations(projectId: pid, silent: false) }
                            }
                        }
                        .disabled(selectedProjectId == nil || store.isLoadingAutomations)
                        .help("Refresh Automations")
                    }

                    Button {
                        PlatformHaptics.lightImpact()
                        showRegisterSheet = true
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "plus")
                                .font(.system(size: 10.5, weight: .bold))
                            #if os(macOS)
                            Text("Register Flow…")
                                .lineLimit(1)
                            #endif
                        }
                    }
                    .vibemuxPillButton(prominent: true, compact: true)
                    .disabled(selectedProject == nil || response?.smithers.available != true)
                    .accessibilityLabel("Register Flow")
                    .fixedSize()
                }
            }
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
                VibemuxGlassButton("Add Project", systemImage: "folder.badge.plus", prominent: true) {
                    store.activeSheet = .newProject
                }
            }
        } else if selectedProjectId == nil {
            ContentUnavailableView {
                Label("Select a Project", systemImage: "calendar.badge.clock")
            } description: {
                Text("Choose an explicit project above to inspect its Smithers schedules and flows.")
            }
        } else if let pid = selectedProjectId {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    FusionReviewSection(projectId: pid, store: store)
                        .id([store.config.baseURL, pid])
                    scheduleContent
                }
                .padding(.horizontal, 18)
                .padding(.vertical, 16)
                .frame(maxWidth: 880, alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .center)
            }
            .refreshable { _ = await store.refreshAutomations(projectId: pid, silent: false) }
        }
    }

    @ViewBuilder
    private var scheduleContent: some View {
        if let res = response {
            if res.smithers.available {
                smithersStatusBanner(res)
                if res.triggers.isEmpty {
                    emptySchedulesCard(res)
                } else {
                    ForEach(res.triggers) { trigger in
                        triggerCard(trigger, projectId: res.projectId, schedulerRunning: res.schedulerRunning)
                    }
                }
            } else {
                smithersUnavailableView(res.smithers)
            }
        } else if let error = store.automationsError {
            ContentUnavailableView {
                Label("Schedules Unavailable", systemImage: "exclamationmark.triangle")
            } description: {
                Text(error)
            } actions: {
                VibemuxGlassButton("Retry", systemImage: "arrow.clockwise") {
                    if let pid = selectedProjectId {
                        Task { _ = await store.refreshAutomations(projectId: pid, silent: false) }
                    }
                }
            }
        } else {
            ProgressView("Loading Smithers schedules…")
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
            VibemuxGlassButton("Check Again", systemImage: "arrow.clockwise") {
                if let pid = selectedProjectId {
                    Task { _ = await store.refreshAutomations(projectId: pid, silent: false) }
                }
            }
        }
    }

    private func smithersStatusBanner(_ res: AutomationsResponse) -> some View {
        VibemuxGlassCard(cornerRadius: 14, padding: 13) {
            VStack(alignment: .leading, spacing: 6) {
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
                        VibemuxGlassBadge(
                            "\(res.pendingApprovalsCount) waiting approval",
                            dotColor: VibemuxTheme.amber,
                            tint: VibemuxTheme.amber
                        )
                    }
                }

                if !res.schedulerRunning {
                    Text("Runs queue durably until smthrs triggers serve is started")
                        .font(.system(size: 11.5))
                        .foregroundStyle(VibemuxTheme.amber)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func emptySchedulesCard(_ res: AutomationsResponse) -> some View {
        VibemuxGlassCard(cornerRadius: 16, padding: 24) {
            VStack(spacing: 12) {
                Image(systemName: "calendar.badge.clock")
                    .font(.system(size: 24, weight: .light))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .frame(width: 52, height: 52)
                    .vibemuxGlassCircle(interactive: false)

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

                VibemuxGlassButton("Register Flow…", systemImage: "plus", prominent: true) {
                    showRegisterSheet = true
                }
                .padding(.top, 2)
            }
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity)
        }
    }

    // MARK: - Schedule Trigger Card

    private func triggerCard(
        _ trigger: AutomationTriggerRecord,
        projectId: String,
        schedulerRunning: Bool
    ) -> some View {
        let isBusy = store.isMutatingAutomationId == trigger.id
        let hasPendingRetry = store.automationRunNowTracker.hasPendingRetry(projectId: projectId, triggerId: trigger.id)

        return VibemuxGlassCard(cornerRadius: 16, padding: 14) {
            VStack(alignment: .leading, spacing: 10) {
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

                    VibemuxGlassBadge(
                        trigger.enabled ? "Enabled" : "Paused",
                        tint: trigger.enabled ? VibemuxTheme.emerald : nil,
                        monospaced: false
                    )

                    if trigger.isQueued {
                        VibemuxGlassBadge(
                            schedulerRunning ? "Queued" : "Queued (stopped)",
                            dotColor: VibemuxTheme.amber,
                            tint: VibemuxTheme.amber,
                            monospaced: false
                        )
                    }

                    Spacer(minLength: 4)

                    // Actions: Run Now + Pause/Resume
                    LiquidGlassGroup(spacing: 6) {
                        HStack(spacing: 6) {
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
                                        .lineLimit(1)
                                }
                            }
                            .vibemuxPillButton(prominent: true, compact: true)
                            .disabled(isBusy)
                            .fixedSize()

                            VibemuxGlassButton(trigger.enabled ? "Pause" : "Resume", compact: true) {
                                Task {
                                    if trigger.enabled {
                                        _ = await store.pauseAutomation(projectId: projectId, id: trigger.id)
                                    } else {
                                        _ = await store.resumeAutomation(projectId: projectId, id: trigger.id)
                                    }
                                }
                            }
                            .disabled(isBusy)
                            .fixedSize()
                        }
                    }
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
            .frame(maxWidth: .infinity, alignment: .leading)
        }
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
    private enum OverlapPolicy: String, CaseIterable, Identifiable {
        case skip
        case queue
        case allow

        var id: String { rawValue }
        var title: String { rawValue.capitalized }
    }

    private enum CatchUpPolicy: String, CaseIterable, Identifiable {
        case none
        case latest
        case all

        var id: String { rawValue }
        var title: String { rawValue.capitalized }
    }

    @Bindable var store: VibemuxStore
    let project: ProjectRecord
    let flows: [AutomationFlowOption]
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var selectedFlowId: String = ""
    @State private var useManualFlowId = false
    @State private var manualFlowId = ""
    @State private var triggerId = ""
    @State private var cron = "0 9 * * *"
    @State private var timezone = TimeZone.current.identifier
    @State private var overlap: OverlapPolicy = .skip
    @State private var catchUp: CatchUpPolicy = .none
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
        VStack(spacing: 0) {
            VibemuxSheetHeader(
                "Register Flow",
                subtitle: project.name,
                onDismiss: { dismiss() }
            )
            .background(VibemuxTheme.elevatedSurface(for: colorScheme))

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VibemuxGlassSection("Target Project", icon: "folder") {
                        HStack {
                            Text("Project")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            Spacer()
                            Text(project.name)
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        }
                        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
                        HStack(alignment: .top) {
                            Text("Root")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            Spacer(minLength: 10)
                            Text(project.rootPath)
                                .font(.system(size: 11, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .multilineTextAlignment(.trailing)
                                .lineLimit(2)
                                .truncationMode(.middle)
                        }
                    }

                    VibemuxGlassSection("Flow", icon: "point.3.connected.trianglepath.dotted") {
                        if !flows.isEmpty {
                            HStack {
                                Text("Discovered Flow")
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                Spacer()
                                Picker("Discovered Flow", selection: $selectedFlowId) {
                                    ForEach(flows) { flow in
                                        Text(flow.displayName).tag(flow.id)
                                    }
                                }
                                .pickerStyle(.menu)
                                .labelsHidden()
                                .disabled(useManualFlowId)
                            }

                            Toggle("Enter Flow ID manually", isOn: $useManualFlowId)
                                .font(.system(size: 12.5))
                        }

                        if useManualFlowId || flows.isEmpty {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("Flow ID")
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                VibemuxGlassTextField(
                                    "e.g. nightly-check",
                                    text: $manualFlowId,
                                    monospaced: true,
                                    compact: true
                                )
                                #if os(iOS)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                #endif
                            }
                        }

                        VStack(alignment: .leading, spacing: 4) {
                            Text("Trigger ID")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            VibemuxGlassTextField(
                                "e.g. nightly-check-9am",
                                text: $triggerId,
                                monospaced: true,
                                compact: true
                            )
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            #endif
                        }
                    }

                    VibemuxGlassSection("Schedule", icon: "calendar.badge.clock") {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Cron Expression")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            VibemuxGlassTextField(
                                "0 9 * * *",
                                text: $cron,
                                monospaced: true,
                                compact: true
                            )
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            #endif
                        }

                        ScrollView(.horizontal, showsIndicators: false) {
                            LiquidGlassGroup(spacing: 6) {
                                HStack(spacing: 6) {
                                    ForEach(cronPresets, id: \.expr) { preset in
                                        let isSelected = cron.trimmingCharacters(in: .whitespacesAndNewlines) == preset.expr
                                        VibemuxGlassButton(
                                            preset.label,
                                            prominent: isSelected,
                                            compact: true
                                        ) {
                                            cron = preset.expr
                                        }
                                    }
                                }
                            }
                        }

                        VStack(alignment: .leading, spacing: 4) {
                            Text("IANA Timezone")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            VibemuxGlassTextField(
                                TimeZone.current.identifier,
                                text: $timezone,
                                monospaced: true,
                                compact: true
                            )
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            #endif
                        }
                    }

                    VibemuxGlassSection("Execution Policy", icon: "slider.horizontal.3") {
                        VStack(alignment: .leading, spacing: 5) {
                            Text("Overlap")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            VibemuxGlassSegmentedControl(
                                options: OverlapPolicy.allCases,
                                selection: $overlap,
                                size: .compact,
                                fullWidth: true
                            ) { $0.title }
                        }

                        VStack(alignment: .leading, spacing: 5) {
                            Text("Catch-Up")
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            VibemuxGlassSegmentedControl(
                                options: CatchUpPolicy.allCases,
                                selection: $catchUp,
                                size: .compact,
                                fullWidth: true
                            ) { $0.title }
                        }

                        if catchUp != .none {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("Max Catch-Up (optional)")
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                VibemuxGlassTextField(
                                    "e.g. 3",
                                    text: $maxCatchUpText,
                                    monospaced: true,
                                    compact: true
                                )
                                #if os(iOS)
                                .keyboardType(.numberPad)
                                #endif
                            }
                        }

                        Toggle("Enable schedule immediately", isOn: $enabled)
                            .font(.system(size: 12.5))

                        Text(
                            enabled
                                ? "Warning: Schedule will become active immediately when smthrs triggers serve is running."
                                : "Starts paused by default. You can inspect or trigger Run Now before enabling."
                        )
                        .font(.system(size: 11.5))
                        .foregroundStyle(enabled ? VibemuxTheme.amber : VibemuxTheme.secondaryInk(for: colorScheme))
                        .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(16)
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            LiquidGlassGroup(spacing: 8) {
                HStack(spacing: 8) {
                    VibemuxGlassButton("Cancel") {
                        dismiss()
                    }

                    Spacer()

                    Button {
                        PlatformHaptics.lightImpact()
                        Task {
                            let parsedMaxCatchUp = Int(maxCatchUpText.trimmingCharacters(in: .whitespacesAndNewlines))
                            let ok = await store.registerAutomation(
                                projectId: project.id,
                                id: triggerId,
                                flowId: resolvedFlowId,
                                cron: cron,
                                timezone: timezone,
                                overlap: overlap.rawValue,
                                catchUp: catchUp.rawValue,
                                maxCatchUp: parsedMaxCatchUp,
                                enabled: enabled
                            )
                            if ok {
                                dismiss()
                            }
                        }
                    } label: {
                        HStack(spacing: 5) {
                            if store.isRegisteringAutomation {
                                ProgressView().controlSize(.mini)
                            }
                            Text(store.isRegisteringAutomation ? "Registering…" : "Register")
                        }
                    }
                    .vibemuxPillButton(prominent: true)
                    .disabled(!canSubmit)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(VibemuxTheme.elevatedSurface(for: colorScheme))
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(minWidth: 460, minHeight: 540)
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
