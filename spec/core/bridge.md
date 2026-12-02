# Agent Bridge

## Story: Prompt any agent on any machine through any other agent with approval gates and audit

> As a user with a MacBook, Windows GPU PC, Linux VPS, Raspberry Pis, and phone, I want any agent (ChatGPT mobile, AlphaPhone, Claude Code, Codex, Antigravity) to safely dispatch work to any other agent on any online node with idempotency and optional human approval.

### Mesh nodes and cross-agent tasks enforce idempotency and approval state

Each approval or rejection is attributed to an authenticated `BridgeActor` (`ActorHuman` or `ActorAgent`) supplied outside the event payload, and every task records its deciding actor in `decidedBy`.

```quint
type NodeKind = NodeMac | NodeWindowsGpu | NodeLinuxVps | NodeRaspberryPi | NodeDockerSwarm
type BridgeActor = ActorHuman | ActorAgent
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
  summary: str
}
type BridgeState = {
  nodes: List[MeshNode],
  tasks: List[BridgeTask],
  auditCount: int
}

pure val initial: BridgeState = {
  nodes: List(),
  tasks: List(),
  auditCount: 0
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

### Requesting a cross-agent task requires an online target node and unique idempotency key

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
  val added: BridgeTask = {
    taskId: taskId,
    idempotencyKey: idempotencyKey,
    fromAgent: fromAgent,
    toAgent: toAgent,
    targetNodeId: targetNodeId,
    requiresApproval: requiresApproval,
    approved: not(requiresApproval),
    decidedBy: ActorAgent,
    status: if (requiresApproval) TaskPendingApproval else TaskQueued,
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

### Audit count and task ledger are append-only across steps

```quint
pure def stepAuditAndTasksMonotonic(before: BridgeState, after: BridgeState): bool =
  after.auditCount >= before.auditCount and after.tasks.length() >= before.tasks.length()
```

### Approved completion and rejection are both reachable

```quint
pure def sometimesApprovedAndCompleted(b: BridgeState): bool =
  b.tasks.some(t => t.requiresApproval and t.status == TaskCompleted)

pure def sometimesTaskRejected(b: BridgeState): bool =
  b.tasks.some(t => t.status == TaskRejected)
```
