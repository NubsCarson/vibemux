# Session Multiplexer

## Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival

> As a developer juggling multiple repos, I want one persistent root chat per project that spawns and supervises child Claude, Codex, Antigravity, OpenCode, or shell sessions, reflects live OSC 7501 status, and archives finished runs so tabs never pile up.

### Projects own one canonical root session and zero or more child sessions

Each session reports `OSC 7501` status (`SessionIdle`, `SessionWorking`, `SessionBlocked`, `SessionDone`) or `SessionArchived`.

```quint
type HarnessKind = HarnessClaude | HarnessCodex | HarnessAntigravity | HarnessOpenCode | HarnessShell
type SessionStatus = SessionIdle | SessionWorking | SessionBlocked | SessionDone | SessionArchived
type Project = {
  projectId: str,
  repoPath: str,
  defaultBranch: str,
  rootSessionId: str,
  autoMerge: bool
}
type Session = {
  sessionId: str,
  projectId: str,
  parentSessionId: str,
  harness: HarnessKind,
  status: SessionStatus,
  blockReason: str
}
type MuxState = {
  projects: List[Project],
  sessions: List[Session],
  archivedCount: int
}

pure val initial: MuxState = {
  projects: List(),
  sessions: List(),
  archivedCount: 0
}

pure val projectIdValues = Set("", "alpha", "vibemux")
pure val repoPathValues = Set("", "/repos/alpha", "/repos/vibemux")
pure val defaultBranchValues = Set("", "develop")
pure val sessionIdValues = Set("", "alpha", "child-1", "child-2")
pure val blockReasonValues = Set("", "ApprovalRequired", "QuotaExhausted")

pure def projectExists(ps: List[Project], id: str): bool =
  ps.some(p => p.projectId == id)

pure def sessionExists(ss: List[Session], id: str): bool =
  ss.some(s => s.sessionId == id)

pure def isSessionActive(ss: List[Session], id: str): bool =
  ss.some(s => s.sessionId == id and s.status != SessionArchived)

pure def isSessionArchived(ss: List[Session], id: str): bool =
  ss.some(s => s.sessionId == id and s.status == SessionArchived)

pure def isSessionArchivable(ss: List[Session], id: str): bool =
  ss.some(s => s.sessionId == id and s.parentSessionId != "" and (s.status == SessionDone or s.status == SessionIdle))
```

### Registering a project creates its single root session atomically

```quint
pure def canRegisterProject(
  m: MuxState,
  projectId: str,
  repoPath: str,
  defaultBranch: str,
  autoMerge: bool
): bool =
  projectId != ""
    and repoPath != ""
    and defaultBranch != ""
    and not(projectExists(m.projects, projectId))
    and not(sessionExists(m.sessions, projectId))

pure def registerProject(
  m: MuxState,
  projectId: str,
  repoPath: str,
  defaultBranch: str,
  autoMerge: bool
): MuxState = {
  val proj: Project = {
    projectId: projectId,
    repoPath: repoPath,
    defaultBranch: defaultBranch,
    rootSessionId: projectId,
    autoMerge: autoMerge
  }
  val root: Session = {
    sessionId: projectId,
    projectId: projectId,
    parentSessionId: "",
    harness: HarnessClaude,
    status: SessionIdle,
    blockReason: ""
  }
  {
    ...m,
    projects: m.projects.append(proj),
    sessions: m.sessions.append(root)
  }
}
```

### Spawning a child session attaches it under an existing project's root session

```quint
pure def canSpawnChildSession(
  m: MuxState,
  sessionId: str,
  projectId: str,
  harness: HarnessKind
): bool =
  sessionId != ""
    and sessionId != projectId
    and projectExists(m.projects, projectId)
    and not(sessionExists(m.sessions, sessionId))

pure def spawnChildSession(
  m: MuxState,
  sessionId: str,
  projectId: str,
  harness: HarnessKind
): MuxState = {
  val child: Session = {
    sessionId: sessionId,
    projectId: projectId,
    parentSessionId: projectId,
    harness: harness,
    status: SessionWorking,
    blockReason: ""
  }
  {
    ...m,
    sessions: m.sessions.append(child)
  }
}
```

### OSC 7501 status updates require a reason when blocked and never archive directly

```quint
pure def canReportOscStatus(
  m: MuxState,
  sessionId: str,
  nextStatus: SessionStatus,
  blockReason: str
): bool =
  nextStatus != SessionArchived
    and isSessionActive(m.sessions, sessionId)
    and (if (nextStatus == SessionBlocked) blockReason != "" else blockReason == "")

pure def reportOscStatus(
  m: MuxState,
  sessionId: str,
  nextStatus: SessionStatus,
  blockReason: str
): MuxState = {
  val nextSessions = m.sessions.listMap(s =>
    if (s.sessionId == sessionId) { ...s, status: nextStatus, blockReason: blockReason }
    else s
  )
  { ...m, sessions: nextSessions }
}
```

### Only idle or done child sessions can be archived, and archived sessions can be reopened

Root project sessions stay permanently active so each project always has its canonical chat.

```quint
pure def canArchiveSession(m: MuxState, sessionId: str): bool =
  isSessionArchivable(m.sessions, sessionId)

pure def archiveSession(m: MuxState, sessionId: str): MuxState = {
  val nextSessions = m.sessions.listMap(s =>
    if (s.sessionId == sessionId) { ...s, status: SessionArchived, blockReason: "" }
    else s
  )
  {
    ...m,
    sessions: nextSessions,
    archivedCount: m.archivedCount + 1
  }
}

pure def canReopenSession(m: MuxState, sessionId: str): bool =
  isSessionArchived(m.sessions, sessionId)

pure def reopenSession(m: MuxState, sessionId: str): MuxState = {
  val nextSessions = m.sessions.listMap(s =>
    if (s.sessionId == sessionId) { ...s, status: SessionIdle, blockReason: "" }
    else s
  )
  { ...m, sessions: nextSessions }
}
```

### Every project has an active root session and every child points to an existing project

```quint
pure def alwaysProjectsHaveActiveRoot(m: MuxState): bool =
  m.projects.every(p => p.rootSessionId == p.projectId and isSessionActive(m.sessions, p.rootSessionId))

pure def alwaysChildrenReferenceProject(m: MuxState): bool =
  m.sessions.every(s =>
    projectExists(m.projects, s.projectId)
      and (s.parentSessionId == "" or s.parentSessionId == s.projectId)
  )

pure def alwaysBlockedSessionHasReason(m: MuxState): bool =
  m.archivedCount >= 0
    and m.sessions.every(s => s.status == SessionBlocked implies s.blockReason != "")
```

### Child sessions never reuse a project's root session ID

Discovered by the proof: without recording that no child session shares a project's root session ID, archiving a child session could not be proved to leave every project's root session active.

```quint
pure def alwaysChildrenNeverTakeRootIds(m: MuxState): bool =
  m.sessions.every(s => s.parentSessionId != "" implies not(projectExists(m.projects, s.sessionId)))
```

### Registered projects are never lost across steps

```quint
pure def stepProjectsNeverShrink(before: MuxState, after: MuxState): bool =
  after.projects.length() >= before.projects.length()
```

### Working child sessions, blocked sessions, and archived sessions are all reachable

```quint
pure def sometimesChildWorking(m: MuxState): bool =
  m.sessions.some(s => s.parentSessionId != "" and s.status == SessionWorking)

pure def sometimesSessionBlocked(m: MuxState): bool =
  m.sessions.some(s => s.status == SessionBlocked)

pure def sometimesChildArchived(m: MuxState): bool =
  m.archivedCount >= 1
```
