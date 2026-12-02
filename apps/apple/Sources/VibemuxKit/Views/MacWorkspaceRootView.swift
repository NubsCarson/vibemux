import SwiftUI

public struct MacWorkspaceRootView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme

    public init(store: VibemuxStore) {
        self.store = store
    }

    public var body: some View {
        ZStack {
            HStack(spacing: 0) {
                SidebarView(store: store)
                    .frame(width: 256)

                Rectangle()
                    .fill(VibemuxTheme.hairline(for: colorScheme))
                    .frame(width: 1)

                WorkspaceCanvasView(store: store)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)

                if store.showDiffInspector && store.selectedSession != nil {
                    DiffInspectorView(store: store)
                        .frame(width: 390)
                        .transition(.move(edge: .trailing).combined(with: .opacity))
                }
            }
            .animation(.easeInOut(duration: 0.2), value: store.showDiffInspector)

            if store.showCommandPalette {
                CommandPaletteView(store: store)
                    .transition(.opacity)
                    .zIndex(20)
            }

            if let banner = store.banner {
                VStack {
                    HStack {
                        Spacer()
                        bannerToast(banner)
                            .padding(.top, 50)
                            .padding(.trailing, 18)
                    }
                    Spacer()
                }
                .transition(.move(edge: .top).combined(with: .opacity))
                .zIndex(30)
            }
        }
        .sheet(item: $store.activeSheet) { sheet in
            switch sheet {
            case .quotas:
                QuotasSheetView(store: store)
            case .worktrees:
                WorktreesSheetView(store: store)
            case .mesh:
                MeshSheetView(store: store)
            case .pair:
                PairSheetView(store: store)
            case .settings:
                SettingsSheetView(store: store)
            case .newProject:
                NewProjectSheetView(store: store)
            case .spawnSubAgent(let projectId):
                SpawnSubAgentSheetView(store: store, initialProjectId: projectId)
            }
        }
        .onAppear {
            store.start()
        }
    }

    private func bannerToast(_ banner: VibemuxBanner) -> some View {
        let accent: Color = switch banner.kind {
        case .info: VibemuxTheme.workingBlue
        case .success: VibemuxTheme.emerald
        case .warning: VibemuxTheme.amber
        case .error: VibemuxTheme.rose
        }
        let icon: String = switch banner.kind {
        case .info: "info.circle.fill"
        case .success: "checkmark.circle.fill"
        case .warning: "exclamationmark.triangle.fill"
        case .error: "xmark.octagon.fill"
        }

        return HStack(spacing: 8) {
            Image(systemName: icon)
                .font(.system(size: 12))
                .foregroundStyle(accent)
            Text(banner.message)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(.primary)
                .lineLimit(2)
            Button {
                withAnimation { store.banner = nil }
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 9.5, weight: .bold))
                    .foregroundStyle(.secondary)
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(accent.opacity(0.35), lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.22), radius: 12, y: 4)
        .frame(maxWidth: 420)
    }
}
