# Agent Bridge

## Story: Prompt any agent on any machine through any other agent with approval gates and audit

> As a user with a MacBook, Windows GPU PC, Linux VPS, Raspberry Pis, and phone, I want any agent (ChatGPT mobile, AlphaPhone, Claude Code, Codex, Antigravity) to safely dispatch work to any other agent on any online node with idempotency and optional human approval.

### Mesh nodes and cross-agent tasks enforce idempotency and approval state

Each approval, rejection, or safety posture change is attributed to an authenticated `BridgeActor` (`ActorHuman` or `ActorAgent`) supplied outside the event payload. The bridge starts in `PostureSupervised` with `lastPostureBy: ActorHuman`, and every task records its deciding actor in `decidedBy` and the active safety posture at request time in `requestedPosture`.

```quint
type NodeKind = NodeMac | NodeWindowsGpu | NodeLinuxVps | NodeRaspberryPi | NodeDockerSwarm
type BridgeActor = ActorHuman | ActorAgent
type SafetyPosture = PostureParanoid | PostureSupervised | PostureAutonomous
type BridgeTaskStatus = TaskPendingApproval | TaskQueued | TaskRunning | TaskCompleted | TaskFailed | TaskRejected
type MeshNode = {
  nodeId: str,
  label: str,
  kind: NodeKind,
  online: bool
}
type BridgeTask = {
  taskId: str,
  idempotencyKey: str,
  fromAgent: str,
  toAgent: str,
  targetNodeId: str,
  requiresApproval: bool,
  approved: bool,
  decidedBy: BridgeActor,
  status: BridgeTaskStatus,
  requestedPosture: SafetyPosture,
  summary: str
}
type BridgeState = {
  nodes: List[MeshNode],
  tasks: List[BridgeTask],
  auditCount: int,
  posture: SafetyPosture,
  lastPostureBy: BridgeActor
}

pure val initial: BridgeState = {
  nodes: List(),
  tasks: List(),
  auditCount: 0,
  posture: PostureSupervised,
  lastPostureBy: ActorHuman
}

pure val nodeIdValues = Set("", "mac-local", "pi-home")
pure val labelValues = Set("", "MacBook", "Raspberry Pi")
pure val taskIdValues = Set("", "task-1", "task-2")
pure val idempotencyKeyValues = Set("", "idem-1", "idem-2")
pure val fromAgentValues = Set("", "phone-chatgpt", "claude-mac")
pure val toAgentValues = Set("", "codex-mac", "pi-ops")
pure val targetNodeIdValues = Set("", "mac-local", "pi-home")
pure val summaryValues = Set("", "Done", "Failed")

pure def nodeExists(ns: List[MeshNode], id: str): bool =
  ns.some(n => n.nodeId == id)

pure def nodeOnline(ns: List[MeshNode], id: str): bool =
  ns.some(n => n.nodeId == id and n.online)

pure def taskExists(ts: List[BridgeTask], id: str): bool =
  ts.some(t => t.taskId == id)

pure def keyExists(ts: List[BridgeTask], key: str): bool =
  ts.some(t => t.idempotencyKey == key)

pure def taskHasStatus(ts: List[BridgeTask], id: str, st: BridgeTaskStatus): bool =
  ts.some(t => t.taskId == id and t.status == st)
```

### Registering and toggling mesh nodes keeps target routing explicit

```quint
pure def canRegisterNode(b: BridgeState, nodeId: str, label: str, kind: NodeKind): bool =
  nodeId != "" and label != "" and not(nodeExists(b.nodes, nodeId))

pure def registerNode(b: BridgeState, nodeId: str, label: str, kind: NodeKind): BridgeState = {
  val added: MeshNode = { nodeId: nodeId, label: label, kind: kind, online: true }
  { ...b, nodes: b.nodes.append(added) }
}

pure def canSetNodeOnline(b: BridgeState, nodeId: str, online: bool): bool =
  nodeExists(b.nodes, nodeId)

pure def setNodeOnline(b: BridgeState, nodeId: str, online: bool): BridgeState = {
  val nextNodes = b.nodes.listMap(n =>
    if (n.nodeId == nodeId) { ...n, online: online }
    else n
  )
  { ...b, nodes: nextNodes }
}
```

### Only a human actor may change the bridge safety posture

Only an authenticated human actor (`ActorHuman`) may switch `posture` between `PostureParanoid`, `PostureSupervised`, and `PostureAutonomous`, and only to a different posture. Requests from `ActorAgent` are always refused so agents can never self-escalate to `PostureAutonomous`.

```quint
pure def canSetPosture(b: BridgeState, by: BridgeActor, nextPosture: SafetyPosture): bool =
  by == ActorHuman and b.posture != nextPosture

pure def setPosture(b: BridgeState, by: BridgeActor, nextPosture: SafetyPosture): BridgeState =
  { ...b, posture: nextPosture, lastPostureBy: by, auditCount: b.auditCount + 1 }

pure val eval_refuse_canSetPosture = { by: ActorAgent, nextPosture: PostureAutonomous }
```

### Requesting a cross-agent task requires an online target node and unique idempotency key

Requesting a task requires non-empty identifiers, a unique `taskId` and `idempotencyKey`, and an online target node. Under `PostureParanoid`, every task enters `TaskPendingApproval` with `approved: false` regardless of `requiresApproval`. Under `PostureSupervised`, `requiresApproval` decides whether the task enters `TaskPendingApproval` or `TaskQueued`. Under `PostureAutonomous` (enabled only by a human), every task enters `TaskQueued` immediately with `approved: true` and `decidedBy: ActorHuman` reflecting standing human authorization.

```quint
pure def canRequestTask(
  b: BridgeState,
  taskId: str,
  idempotencyKey: str,
  fromAgent: str,
  toAgent: str,
  targetNodeId: str,
  requiresApproval: bool
): bool =
  taskId != ""
    and idempotencyKey != ""
    and fromAgent != ""
    and toAgent != ""
    and not(taskExists(b.tasks, taskId))
    and not(keyExists(b.tasks, idempotencyKey))
    and nodeOnline(b.nodes, targetNodeId)

pure def requestTask(
  b: BridgeState,
  taskId: str,
  idempotencyKey: str,
  fromAgent: str,
  toAgent: str,
  targetNodeId: str,
  requiresApproval: bool
): BridgeState = {
  val effectivePending =
    if (b.posture == PostureParanoid) true
    else if (b.posture == PostureAutonomous) false
    else requiresApproval
  val initialApproved =
    if (b.posture == PostureParanoid) false
    else if (b.posture == PostureAutonomous) true
    else not(requiresApproval)
  val initialDecidedBy =
    if (b.posture == PostureAutonomous) ActorHuman
    else ActorAgent
  val added: BridgeTask = {
    taskId: taskId,
    idempotencyKey: idempotencyKey,
    fromAgent: fromAgent,
    toAgent: toAgent,
    targetNodeId: targetNodeId,
    requiresApproval: requiresApproval,
    approved: initialApproved,
    decidedBy: initialDecidedBy,
    status: if (effectivePending) TaskPendingApproval else TaskQueued,
    requestedPosture: b.posture,
    summary: ""
  }
  {
    ...b,
    tasks: b.tasks.append(added),
    auditCount: b.auditCount + 1
  }
}
```

### Pending tasks require explicit human approval or rejection before execution

Only an authenticated human actor (`ActorHuman`) may approve or reject a pending task; requests sent by an agent actor (`ActorAgent`) are always refused so agents cannot self-approve.

```quint
pure def canApproveTask(b: BridgeState, taskId: str, by: BridgeActor): bool =
  by == ActorHuman and taskHasStatus(b.tasks, taskId, TaskPendingApproval)

pure def approveTask(b: BridgeState, taskId: str, by: BridgeActor): BridgeState = {
  val nextTasks = b.tasks.listMap(t =>
    if (t.taskId == taskId) { ...t, approved: true, decidedBy: by, status: TaskQueued }
    else t
  )
  { ...b, tasks: nextTasks, auditCount: b.auditCount + 1 }
}

pure def canRejectTask(b: BridgeState, taskId: str, by: BridgeActor): bool =
  by == ActorHuman and taskHasStatus(b.tasks, taskId, TaskPendingApproval)

pure def rejectTask(b: BridgeState, taskId: str, by: BridgeActor): BridgeState = {
  val nextTasks = b.tasks.listMap(t =>
    if (t.taskId == taskId) { ...t, decidedBy: by, status: TaskRejected }
    else t
  )
  { ...b, tasks: nextTasks, auditCount: b.auditCount + 1 }
}

pure val eval_refuse_canApproveTask = { taskId: "task-1", by: ActorAgent }
pure val eval_refuse_canRejectTask = { taskId: "task-1", by: ActorAgent }
```

### Queued tasks run and transition to terminal completion or failure

```quint
pure def canStartTask(b: BridgeState, taskId: str): bool =
  taskHasStatus(b.tasks, taskId, TaskQueued)

pure def startTask(b: BridgeState, taskId: str): BridgeState = {
  val nextTasks = b.tasks.listMap(t =>
    if (t.taskId == taskId) { ...t, status: TaskRunning }
    else t
  )
  { ...b, tasks: nextTasks, auditCount: b.auditCount + 1 }
}

pure def canCompleteTask(b: BridgeState, taskId: str, summary: str): bool =
  summary != "" and taskHasStatus(b.tasks, taskId, TaskRunning)

pure def completeTask(b: BridgeState, taskId: str, summary: str): BridgeState = {
  val nextTasks = b.tasks.listMap(t =>
    if (t.taskId == taskId) { ...t, status: TaskCompleted, summary: summary }
    else t
  )
  { ...b, tasks: nextTasks, auditCount: b.auditCount + 1 }
}

pure def canFailTask(b: BridgeState, taskId: str, summary: str): bool =
  summary != "" and taskHasStatus(b.tasks, taskId, TaskRunning)

pure def failTask(b: BridgeState, taskId: str, summary: str): BridgeState = {
  val nextTasks = b.tasks.listMap(t =>
    if (t.taskId == taskId) { ...t, status: TaskFailed, summary: summary }
    else t
  )
  { ...b, tasks: nextTasks, auditCount: b.auditCount + 1 }
}
```

### Approval-gated tasks never run or complete without explicit approval and always reference registered nodes

```quint
pure def alwaysApprovalAndAuditInvariant(b: BridgeState): bool =
  b.auditCount >= 0
    and b.tasks.every(t =>
      nodeExists(b.nodes, t.targetNodeId)
        and ((t.status == TaskQueued or t.status == TaskRunning or t.status == TaskCompleted) implies (not(t.requiresApproval) or t.approved))
    )
```

### Only a human actor may approve or reject a pending task

Every approval-gated task that becomes approved and every rejected task must record `ActorHuman` as its deciding actor; an agent (`ActorAgent`) can never approve or reject a task.

```quint
pure def alwaysHumanOnlyDecisions(b: BridgeState): bool =
  b.tasks.every(t =>
    ((t.requiresApproval and t.approved) implies t.decidedBy == ActorHuman)
      and (t.status == TaskRejected implies t.decidedBy == ActorHuman)
  )
```

### Bridge task IDs are always unique

Discovered by the proof: without recording that every task entry has a distinct `taskId`, starting or completing a task could not be proved to affect only the targeted task and preserve approval invariants.

```quint
pure def alwaysUniqueTaskIds(b: BridgeState): bool =
  b.tasks.every(a => b.tasks.select(t => t.taskId == a.taskId).length() == 1)
```

### Active safety posture is always valid and human-authorized

The active safety posture is always one of `PostureParanoid`, `PostureSupervised`, or `PostureAutonomous`, and `lastPostureBy` is always `ActorHuman`.

```quint
pure def alwaysPostureValid(b: BridgeState): bool =
  (b.posture == PostureParanoid or b.posture == PostureSupervised or b.posture == PostureAutonomous)
    and b.lastPostureBy == ActorHuman
```

### Tasks requested under paranoid posture always require explicit human approval

Every task requested while `posture` is `PostureParanoid` (`requestedPosture == PostureParanoid`) can never be approved, queued, running, or completed unless `approved` is true and `decidedBy` is `ActorHuman`, even when `requiresApproval` was false or the posture later changes.

```quint
pure def alwaysParanoidTasksNeedApproval(b: BridgeState): bool =
  b.tasks.every(t =>
    t.requestedPosture == PostureParanoid implies
      (
        ((t.status == TaskQueued or t.status == TaskRunning or t.status == TaskCompleted) implies (t.approved and t.decidedBy == ActorHuman))
          and (t.approved implies t.decidedBy == ActorHuman)
      )
  )
```

### Audit count and task ledger are append-only across steps

```quint
pure def stepAuditAndTasksMonotonic(before: BridgeState, after: BridgeState): bool =
  after.auditCount >= before.auditCount and after.tasks.length() >= before.tasks.length()
```

### An agent can never change the bridge safety posture

Across any transition, `posture` may change only via `setPosture` executed by an authenticated human (`after.lastPostureBy == ActorHuman`); no other transition and no `ActorAgent` can ever alter `posture`.

```quint
pure def stepAgentNeverChangesPosture(before: BridgeState, via: str, after: BridgeState): bool =
  (before.posture != after.posture) implies (via == "setPosture" and after.lastPostureBy == ActorHuman)
```

### Approved completion and rejection are both reachable

```quint
pure def sometimesApprovedAndCompleted(b: BridgeState): bool =
  b.tasks.some(t => t.requiresApproval and t.status == TaskCompleted)

pure def sometimesTaskRejected(b: BridgeState): bool =
  b.tasks.some(t => t.status == TaskRejected)
```

### Autonomous auto-queuing and paranoid forced approval are both reachable

Switching to `PostureAutonomous` can auto-queue an approval-flagged task with `decidedBy: ActorHuman`, and switching to `PostureParanoid` forces a task requested with `requiresApproval: false` into `TaskPendingApproval`.

```quint
pure def sometimesAutonomousAutoQueued(b: BridgeState): bool =
  b.tasks.some(t =>
    t.requestedPosture == PostureAutonomous
      and t.requiresApproval
      and t.approved
      and t.decidedBy == ActorHuman
      and t.status == TaskQueued
  )

pure def sometimesParanoidForcesApproval(b: BridgeState): bool =
  b.tasks.some(t =>
    t.requestedPosture == PostureParanoid
      and not(t.requiresApproval)
      and not(t.approved)
      and t.status == TaskPendingApproval
  )
```

### Opt-in project-scoped Review with Claude + Codex via Smithers Fusions under a disposable read-only diff context

In Automations, the user selects a project and a Git diff scope. The host previews the change and binds the user's review request to its hash. The Claude Code CLI and Codex CLI review that snapshot using their respective host credentials. The phone shows each CLI's availability, each attributed review, the synthesis, and the persisted run identity. Only an explicit start may invoke the reviewers. Retrying the same gesture returns its existing run. Reopening a run reads its results. An interrupted run or a missing provider result remains visible as a failure.

```quint
pure def fusionReviewComplete(claudeReviewed: bool, codexReviewed: bool, judgeCompleted: bool, hasSynthesis: bool): bool =
  claudeReviewed and codexReviewed and judgeCompleted and hasSynthesis
```

### Revocable narrow-scoped per-device grants require protected transport and explicit Mac approval

Paired phones authenticate with individually revocable per-device grants (`vbm_dev_*`) scoped to least-privilege capabilities (`read`, `chat`, `glass:watch`, `glass:control`) rather than the host admin token or provider credentials. Opt-in same-owner bootstrap enrollment requires protected transport (direct TLS with QR-pinned certificate fingerprint, genuine loopback, or a positively verified tailnet peer — never unverified cleartext LAN HTTP), creates a pending enrollment requiring explicit local Mac approval, and allows one-time token claim. Revoking a device grant immediately invalidates any active bootstrap secret, closes open SSE and Window Glass streams, and releases held control. Centralized pre-dispatch authorization fails closed on unknown or admin-only routes, and legacy terminal pairings are never upgraded into real external-window access.

```quint
pure def deviceGrantAccessAllowed(
  notRevoked: bool,
  transportProtected: bool,
  macApproved: bool,
  hasRequiredScope: bool,
  isExternalWindow: bool,
  isLegacyPairing: bool
): bool =
  notRevoked
    and transportProtected
    and macApproved
    and hasRequiredScope
    and not(isExternalWindow and isLegacyPairing)
```

### Single-window Window Glass input fails closed on focus, Secure Input, screen lock, identity, and Accessibility

Window Glass streams one explicitly selected window over dedicated `/api/window-glass/*` routes isolated from `/mcp` and automation endpoints, opening in Watch-Only mode (`Watching · Zero Input`). Remote input requires explicit Take Over with a matching monotonic `controlEpoch`, exact `(windowId, windowInstanceId, ownerPid)` identity, active focus without minimization or window close, no macOS Secure Input, and an unlocked screen. Real external windows additionally require explicit user consent through Apple's single-window system picker, granted Screen Recording permission, a non-legacy approved grant, and macOS Accessibility permission before accepting control or input (remaining Watch-Only otherwise).

```quint
pure def windowGlassInputAllowed(
  isControlled: bool,
  epochMatches: bool,
  windowIdentityMatches: bool,
  focused: bool,
  windowMinimized: bool,
  windowClosed: bool,
  secureInputActive: bool,
  screenLocked: bool,
  isExternalWindow: bool,
  pickerConsentVerified: bool,
  screenRecordingGranted: bool,
  accessibilityGranted: bool,
  isLegacyPairing: bool
): bool =
  isControlled
    and epochMatches
    and windowIdentityMatches
    and focused
    and not(windowMinimized)
    and not(windowClosed)
    and not(secureInputActive)
    and not(screenLocked)
    and (isExternalWindow implies (pickerConsentVerified and screenRecordingGranted and accessibilityGranted and not(isLegacyPairing)))
```
