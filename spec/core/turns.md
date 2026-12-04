# Structured Turns, Plan Mode, Provider Handoff, and Git Ship

## Story: Run structured agent turns with Plan mode, approval gates, mid-thread provider handoffs, rollback, and admin-only Git shipping

> As a developer supervising coding agents from desktop and phone, I want structured turns with Plan-before-Build proposals, explicit approval gates, safe idle-only mid-thread provider handoffs, conversation-first rollback, secret-safe Git tokens, and admin-only checked Git shipping so no agent can bypass approvals, switch providers mid-turn, leak tokens, or ship unverified branches.

### Turn state tracks lifecycle status, Plan mode, active provider, checkpoints, secrets, and checked ship targets

Each turn mutation is attributed to an authenticated `TurnCaller` (`AdminCaller`, `ChatCaller`, or `ReadCaller`) supplied outside the event payload. Sessions start idle (`TurnIdle`) in `ModeBuild` with `PlanNone`, active provider `ProviderClaude`, no pending handoff, zero counters, `conversationReverted: false`, `lastShipBy: AdminCaller`, empty `lastShippedBranch`, and an empty branded `SecretShipToken`. A `ShipTarget` is valid only when `expectedBranch` is non-empty, matches `currentBranch`, and `secretsClean` holds.

```quint
import endpoint.* from "../kinds/endpoint"

type TurnCaller = AdminCaller | ChatCaller | ReadCaller
type TurnStatus = TurnIdle | TurnRunning | TurnAwaitingApproval
type InteractionMode = ModeBuild | ModePlan
type PlanState = PlanNone | PlanProposed | PlanImplemented
type TurnProvider = ProviderClaude | ProviderCodex | ProviderOpenCode
type SecretShipToken = str
type ShipTarget = {
  expectedBranch: str,
  currentBranch: str,
  secretsClean: bool
}
type TurnState = {
  turnStatus: TurnStatus,
  interactionMode: InteractionMode,
  planState: PlanState,
  provider: TurnProvider,
  hasPendingHandoff: bool,
  handoffCount: int,
  resolvedApprovals: int,
  checkpointCount: int,
  shippedCount: int,
  conversationReverted: bool,
  lastShipBy: TurnCaller,
  lastShippedBranch: str,
  shipToken: SecretShipToken
}

pure val initial: TurnState = {
  turnStatus: TurnIdle,
  interactionMode: ModeBuild,
  planState: PlanNone,
  provider: ProviderClaude,
  hasPendingHandoff: false,
  handoffCount: 0,
  resolvedApprovals: 0,
  checkpointCount: 0,
  shippedCount: 0,
  conversationReverted: false,
  lastShipBy: AdminCaller,
  lastShippedBranch: "",
  shipToken: ""
}

pure val targetValues = Set(
  { expectedBranch: "feat/turns", currentBranch: "feat/turns", secretsClean: true },
  { expectedBranch: "feat/turns", currentBranch: "main", secretsClean: true },
  { expectedBranch: "feat/turns", currentBranch: "feat/turns", secretsClean: false },
  { expectedBranch: "", currentBranch: "", secretsClean: true }
)

pure def validShipTarget(target: ShipTarget): bool =
  target.expectedBranch != ""
    and target.expectedBranch == target.currentBranch
    and target.secretsClean
```

### Ship tokens are branded secrets with redacted display and dedicated Git-auth egress

`shipToken` is held as a branded `SecretShipToken` and can never flow into non-secret fields or returns. Public display uses `declassifyTokenRedacted` (which always returns `"***"`), while whole-secret release for Git authentication goes strictly through `declassifyToGitAuth` in an egress module. Only `AdminCaller` may update `shipToken`, and only while `turnStatus == TurnIdle`.

```quint
pure def declassifyTokenRedacted(t: SecretShipToken): str = "***"

pure def declassifyToGitAuth(t: SecretShipToken): str = t

pure def canConfigureShipToken(s: TurnState, by: TurnCaller): bool =
  by == AdminCaller and s.turnStatus == TurnIdle

pure def configureShipToken(s: TurnState, by: TurnCaller, shipToken: SecretShipToken): TurnState =
  { ...s, shipToken: shipToken }
```

### Starting, completing, and interrupting turns keep checkpoints strictly to completed Build runs

`AdminCaller` and `ChatCaller` may start a turn only from `TurnIdle` (`ReadCaller` is always refused), consuming any pending provider handoff, incrementing `handoffCount` when a handoff was pending, clearing any unimplemented `PlanProposed`, and resetting `conversationReverted`. Completing a running turn returns to `TurnIdle` and increments `checkpointCount` only when `interactionMode == ModeBuild`. Interrupting a `TurnRunning` or `TurnAwaitingApproval` turn returns cleanly to `TurnIdle` without creating a checkpoint.

```quint
pure def canStartTurn(s: TurnState, by: TurnCaller): bool =
  (by == AdminCaller or by == ChatCaller)
    and s.turnStatus == TurnIdle

pure def startTurn(s: TurnState, by: TurnCaller): TurnState = {
  ...s,
  turnStatus: TurnRunning,
  hasPendingHandoff: false,
  handoffCount: if (s.hasPendingHandoff) s.handoffCount + 1 else s.handoffCount,
  planState: if (s.planState == PlanProposed) PlanNone else s.planState,
  conversationReverted: false
}

pure def canCompleteTurn(s: TurnState, by: TurnCaller): bool =
  (by == AdminCaller or by == ChatCaller)
    and s.turnStatus == TurnRunning

pure def completeTurn(s: TurnState, by: TurnCaller): TurnState = {
  ...s,
  turnStatus: TurnIdle,
  checkpointCount: if (s.interactionMode == ModeBuild) s.checkpointCount + 1 else s.checkpointCount
}

pure def canInterruptTurn(s: TurnState, by: TurnCaller): bool =
  (by == AdminCaller or by == ChatCaller)
    and (s.turnStatus == TurnRunning or s.turnStatus == TurnAwaitingApproval)

pure def interruptTurn(s: TurnState, by: TurnCaller): TurnState = {
  ...s,
  turnStatus: TurnIdle
}
```

### Plan mode halts after proposing a plan and atomic implementation transitions into a Build turn

`AdminCaller` or `ChatCaller` may flip `interactionMode` while `TurnIdle` via `updateSettings` (clearing any unimplemented `PlanProposed` when switching manually back to `ModeBuild`). While `TurnRunning` in `ModePlan`, `proposePlan` records `planState = PlanProposed` and halts the turn to `TurnIdle`. When `TurnIdle` with `planState == PlanProposed`, `implementPlan` atomically switches `interactionMode` to `ModeBuild`, sets `planState` to `PlanImplemented`, consumes any pending handoff, clears `conversationReverted`, and enters `TurnRunning`.

```quint
pure def canUpdateSettings(s: TurnState, by: TurnCaller, nextMode: InteractionMode): bool =
  (by == AdminCaller or by == ChatCaller)
    and s.turnStatus == TurnIdle
    and nextMode != s.interactionMode

pure def updateSettings(s: TurnState, by: TurnCaller, nextMode: InteractionMode): TurnState = {
  ...s,
  interactionMode: nextMode,
  planState: if (nextMode == ModeBuild and s.planState == PlanProposed) PlanNone else s.planState
}

pure def canProposePlan(s: TurnState, by: TurnCaller): bool =
  (by == AdminCaller or by == ChatCaller)
    and s.turnStatus == TurnRunning
    and s.interactionMode == ModePlan

pure def proposePlan(s: TurnState, by: TurnCaller): TurnState = {
  ...s,
  planState: PlanProposed,
  turnStatus: TurnIdle
}

pure def canImplementPlan(s: TurnState, by: TurnCaller): bool =
  (by == AdminCaller or by == ChatCaller)
    and s.turnStatus == TurnIdle
    and s.planState == PlanProposed

pure def implementPlan(s: TurnState, by: TurnCaller): TurnState = {
  ...s,
  interactionMode: ModeBuild,
  planState: PlanImplemented,
  turnStatus: TurnRunning,
  hasPendingHandoff: false,
  handoffCount: if (s.hasPendingHandoff) s.handoffCount + 1 else s.handoffCount,
  conversationReverted: false
}
```

### Approval gates pause a running turn until explicitly approved or declined

`requestApproval` pauses a `TurnRunning` turn into `TurnAwaitingApproval`. `resolveApproval` transitions `TurnAwaitingApproval` back to `TurnRunning` when `approved` is true or to `TurnIdle` when declined, incrementing `resolvedApprovals`. Both require `AdminCaller` or `ChatCaller`.

```quint
pure def canRequestApproval(s: TurnState, by: TurnCaller): bool =
  (by == AdminCaller or by == ChatCaller)
    and s.turnStatus == TurnRunning

pure def requestApproval(s: TurnState, by: TurnCaller): TurnState = {
  ...s,
  turnStatus: TurnAwaitingApproval
}

pure def canResolveApproval(s: TurnState, by: TurnCaller): bool =
  (by == AdminCaller or by == ChatCaller)
    and s.turnStatus == TurnAwaitingApproval

pure def resolveApproval(s: TurnState, by: TurnCaller, approved: bool): TurnState = {
  ...s,
  turnStatus: if (approved) TurnRunning else TurnIdle,
  resolvedApprovals: s.resolvedApprovals + 1
}
```

### Mid-thread provider switches happen only while idle and queue a handoff for the next turn

`switchProvider` is strictly refused unless the caller is `AdminCaller` or `ChatCaller`, `turnStatus == TurnIdle`, and `nextProvider != s.provider`. It switches `provider` and sets `hasPendingHandoff = true` so the next `startTurn` or `implementPlan` consumes the handoff.

```quint
pure def canSwitchProvider(s: TurnState, by: TurnCaller, nextProvider: TurnProvider): bool =
  (by == AdminCaller or by == ChatCaller)
    and s.turnStatus == TurnIdle
    and nextProvider != s.provider

pure def switchProvider(s: TurnState, by: TurnCaller, nextProvider: TurnProvider): TurnState = {
  ...s,
  provider: nextProvider,
  hasPendingHandoff: true
}
```

### Rollback decrements checkpoints while idle and marks conversation-first revert on Codex

`rollbackTurn` requires `AdminCaller` or `ChatCaller`, `turnStatus == TurnIdle`, and `checkpointCount > 0`. It decrements `checkpointCount` by one and sets `conversationReverted` to true when the active provider is `ProviderCodex` (false otherwise).

```quint
pure def canRollbackTurn(s: TurnState, by: TurnCaller): bool =
  (by == AdminCaller or by == ChatCaller)
    and s.turnStatus == TurnIdle
    and s.checkpointCount > 0

pure def rollbackTurn(s: TurnState, by: TurnCaller): TurnState = {
  ...s,
  checkpointCount: s.checkpointCount - 1,
  conversationReverted: s.provider == ProviderCodex
}
```

### One-click Git shipping requires an Admin caller, an idle turn, and a valid ship target

`shipGit` is strictly restricted to `AdminCaller` while `turnStatus == TurnIdle` and `validShipTarget(target)` holds (non-empty matching branch and clean secret scan). `ChatCaller`, `ReadCaller`, mismatched branches, and failed secret scans are always refused.

```quint
pure def canShipGit(s: TurnState, by: TurnCaller, target: ShipTarget): bool =
  by == AdminCaller
    and s.turnStatus == TurnIdle
    and validShipTarget(target)

pure def shipGit(s: TurnState, by: TurnCaller, target: ShipTarget): TurnState = {
  ...s,
  shippedCount: s.shippedCount + 1,
  lastShipBy: by,
  lastShippedBranch: target.currentBranch
}
```

### Updating session settings exposes PATCH /api/sessions/:id/settings to chat callers

```quint
pure val updateSettingsRoute: Endpoint = {
  method: Patch,
  path: "/api/sessions/:id/settings",
  does: "updateSettings",
  as: senderName(ChatCaller),
  machine: reflected
}
```

### Switching providers exposes POST /api/sessions/:id/switch-provider to chat callers

```quint
pure val switchProviderRoute: Endpoint = {
  method: Post,
  path: "/api/sessions/:id/switch-provider",
  does: "switchProvider",
  as: senderName(ChatCaller),
  machine: reflected
}
```

### Implementing a proposed plan exposes POST /api/sessions/:id/plan/:planId/implement to chat callers

```quint
pure val implementPlanRoute: Endpoint = {
  method: Post,
  path: "/api/sessions/:id/plan/:planId/implement",
  does: "implementPlan",
  as: senderName(ChatCaller),
  machine: reflected
}
```

### Resolving a pending approval exposes POST /api/sessions/:id/approvals/:requestId to chat callers

```quint
pure val resolveApprovalRoute: Endpoint = {
  method: Post,
  path: "/api/sessions/:id/approvals/:requestId",
  does: "resolveApproval",
  as: senderName(ChatCaller),
  machine: reflected
}
```

### One-click Git shipping exposes POST /api/sessions/:id/git/ship strictly to admin callers

```quint
pure val shipGitRoute: Endpoint = {
  method: Post,
  path: "/api/sessions/:id/git/ship",
  does: "shipGit",
  as: senderName(AdminCaller),
  machine: reflected
}
```

### Counters stay non-negative and pending proposals, handoffs, and Codex reverts only exist while idle

```quint
pure def alwaysTurnLifecycleSafe(s: TurnState): bool =
  s.checkpointCount >= 0
    and s.shippedCount >= 0
    and s.handoffCount >= 0
    and s.resolvedApprovals >= 0
    and (s.planState == PlanProposed implies (s.turnStatus == TurnIdle and s.interactionMode == ModePlan))
    and (s.hasPendingHandoff implies s.turnStatus == TurnIdle)
    and (s.conversationReverted implies s.turnStatus == TurnIdle)
```

### Git ships are always authorized by an Admin caller on a non-empty verified branch

```quint
pure def alwaysShipAuthorizedByAdmin(s: TurnState): bool =
  s.lastShipBy == AdminCaller
    and (s.shippedCount > 0 implies s.lastShippedBranch != "")
```

### Provider changes occur only via switchProvider while idle and always queue a handoff

```quint
pure def stepProviderSwitchOnlyWhileIdle(before: TurnState, via: str, after: TurnState): bool =
  (after.provider != before.provider) implies (via == "switchProvider" and before.turnStatus == TurnIdle and after.hasPendingHandoff)
```

### Proposing a plan halts to idle and implementing it atomically enters Build mode

```quint
pure def stepPlanLifecycleAtomic(before: TurnState, via: str, after: TurnState): bool =
  (via == "proposePlan" implies (before.turnStatus == TurnRunning and before.interactionMode == ModePlan and after.planState == PlanProposed and after.turnStatus == TurnIdle))
    and (via == "implementPlan" implies (before.turnStatus == TurnIdle and before.planState == PlanProposed and after.interactionMode == ModeBuild and after.planState == PlanImplemented and after.turnStatus == TurnRunning and not(after.hasPendingHandoff)))
```

### Checkpoints grow only on completed Build turns and shrink only on idle rollbacks

```quint
pure def stepCheckpointsAndRollbackSafe(before: TurnState, via: str, after: TurnState): bool =
  (after.checkpointCount > before.checkpointCount implies (via == "completeTurn" and before.turnStatus == TurnRunning and before.interactionMode == ModeBuild and after.checkpointCount == before.checkpointCount + 1))
    and (after.checkpointCount < before.checkpointCount implies (via == "rollbackTurn" and before.turnStatus == TurnIdle and before.checkpointCount > 0 and after.checkpointCount == before.checkpointCount - 1))
    and ((via == "rollbackTurn" and before.provider == ProviderCodex) implies after.conversationReverted)
```

### Shipping, handoff, and approval counters never decrease and only Admin Git ship increments shippedCount

```quint
pure def stepShipAndCountersMonotonic(before: TurnState, via: str, after: TurnState): bool =
  after.shippedCount >= before.shippedCount
    and after.handoffCount >= before.handoffCount
    and after.resolvedApprovals >= before.resolvedApprovals
    and ((after.shippedCount != before.shippedCount) implies (via == "shipGit" and before.turnStatus == TurnIdle and after.shippedCount == before.shippedCount + 1 and after.lastShipBy == AdminCaller and after.lastShippedBranch != ""))
```

### Plan implementation, approval resolution, provider handoff consumption, Codex rollback, and Admin Git ship are all reachable

```quint
pure def sometimesPlanImplemented(s: TurnState): bool =
  s.planState == PlanImplemented and s.interactionMode == ModeBuild and s.turnStatus == TurnRunning

pure def sometimesApprovalResolved(s: TurnState): bool =
  s.resolvedApprovals > 0 and s.turnStatus == TurnRunning

pure def sometimesHandoffConsumed(s: TurnState): bool =
  s.handoffCount > 0 and not(s.hasPendingHandoff) and s.turnStatus == TurnRunning

pure def sometimesCodexRollback(s: TurnState): bool =
  s.conversationReverted and s.provider == ProviderCodex and s.turnStatus == TurnIdle

pure def sometimesAdminShipped(s: TurnState): bool =
  s.shippedCount > 0 and s.lastShipBy == AdminCaller and s.lastShippedBranch != ""
```
