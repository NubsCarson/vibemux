# Control Plane UI

The web and mobile PWA Control Plane in `apps/app` reflects live state from `vibemuxd` over `/api/snapshot` and SSE terminal streams, with zero mock fallback data.

## Story: Navigate Control Plane panels cleanly across desktop and mobile

> As a developer managing projects, quotas, worktrees, and remote agent approvals, I want to switch cleanly between Workspace, Quotas, Worktrees, and Mesh panels while keeping the active project selected.

### Control plane navigation tracks the active view and selected project

```quint
type PanelView = PanelWorkspace | PanelQuotas | PanelWorktrees | PanelMesh
type UiNav = { activePanel: PanelView, selectedProjectId: str }

pure val initial: UiNav = { activePanel: PanelWorkspace, selectedProjectId: "" }
pure val projectIdValues = Set("", "alpha", "vibemux")

pure def canSelectPanel(u: UiNav, panel: PanelView): bool = u.activePanel != panel
pure def selectPanel(u: UiNav, panel: PanelView): UiNav = { ...u, activePanel: panel }

pure def canSelectProject(u: UiNav, projectId: str): bool = projectId != "" and u.selectedProjectId != projectId
pure def selectProject(u: UiNav, projectId: str): UiNav = { ...u, selectedProjectId: projectId }

pure def alwaysValidUiNav(u: UiNav): bool =
  u.activePanel == PanelWorkspace
    or u.activePanel == PanelQuotas
    or u.activePanel == PanelWorktrees
    or u.activePanel == PanelMesh

pure def sometimesVisitedMeshWithProject(u: UiNav): bool =
  u.activePanel == PanelMesh and u.selectedProjectId != ""
```
