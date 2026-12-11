# Control Plane Operations & Safeguards

## Story: Enforce zero-token gate scripts, zero-secret-egress MCP auth proxy, undo-close grace buffer, keep-awake release, and bounded always-resume

> As a developer supervising long-running coding agents and scheduled automations, I want pre-flight gate scripts that spend zero LLM tokens when quiet, a centralized MCP auth proxy that never leaks raw upstream tokens into spawned agent environments, an undo-close grace timer that keeps child PTYs alive until expiry while protecting root sessions, automatic sleep-inhibit release when all work goes idle, and bounded always-resume watchdogs that never loop endlessly.

### Operations state tracks zero-token gate runs, MCP secret containment, undo-close lifecycle, keep-awake activity, and always-resume bounds

Each privileged mutation is attributed to an authenticated `OpsCaller` (`OpsAdmin`, `OpsAgent`, or `OpsGuest`) supplied outside the event payload. The machine starts with zero LLM turns invoked, zero gate skips and errors, zero MCP upstreams and zero exposed agent environment secrets, an active non-root session (`CloseActive`, `ptyAlive: true`, `undoGraceSec: 0`), keep-awake enabled with zero active work (`keepAwakeActive: false`), and `alwaysResumeEnabled: false` with `maxResumeAttempts: 3`.

```quint
import endpoint.* from "../kinds/endpoint"

type GateDecision = GateSkip | GatePass | GateError
type CloseState = CloseActive | ClosePendingUndo | CloseFinalized
type OpsCaller = OpsAdmin | OpsAgent | OpsGuest
type SecretMcpToken = str

type OpsState = {
  llmTurnsInvoked: int,
  skippedByGateCount: int,
  gateErrorCount: int,
  mcpUpstreamsCount: int,
  agentEnvSecretsExposed: int,
  isRootSession: bool,
  closeState: CloseState,
  ptyAlive: bool,
  undoGraceSec: int,
  undoRestoredCount: int,
  keepAwakeEnabled: bool,
  workingCount: int,
  activeWaitCount: int,
  keepAwakeActive: bool,
  alwaysResumeEnabled: bool,
  resumeAttempts: int,
  maxResumeAttempts: int
}

pure val initial: OpsState = {
  llmTurnsInvoked: 0,
  skippedByGateCount: 0,
  gateErrorCount: 0,
  mcpUpstreamsCount: 0,
  agentEnvSecretsExposed: 0,
  isRootSession: false,
  closeState: CloseActive,
  ptyAlive: true,
  undoGraceSec: 0,
  undoRestoredCount: 0,
  keepAwakeEnabled: true,
  workingCount: 0,
  activeWaitCount: 0,
  keepAwakeActive: false,
  alwaysResumeEnabled: false,
  resumeAttempts: 0,
  maxResumeAttempts: 3
}

pure val exitCodeValues = Set(0, 1)
pure val graceSecValues = Set(-1, 0, 60, 300, 301)
pure val nextWorkingValues = Set(0, 1, 2)
pure val nextWaitsValues = Set(0, 1)
pure val maxAttemptsValues = Set(0, 1, 3, 6)

pure def validUndoCloseGraceSec(sec: int): bool =
  sec >= 0 and sec <= 300

pure def validMaxResumeAttempts(maxAttempts: int): bool =
  maxAttempts >= 1 and maxAttempts <= 5

pure def shouldKeepAwake(isEnabled: bool, working: int, waits: int): bool =
  isEnabled and (working > 0 or waits > 0)

pure def classifyGateOutcome(exitCode: int, stdoutNonEmpty: bool): GateDecision =
  if (exitCode != 0) GateError
  else if (stdoutNonEmpty) GatePass
  else GateSkip

pure def isAutoResumeAllowed(isEnabled: bool, attempts: int, maxAttempts: int): bool =
  isEnabled and validMaxResumeAttempts(maxAttempts) and attempts >= 0 and attempts < maxAttempts
```

### Upstream MCP credentials are branded secrets with redacted display and dedicated server-side proxy header egress

Each registered upstream MCP server credential is typed as a branded `SecretMcpToken` and never stored in `OpsState` public fields, snapshots, audit logs, or spawned agent environments. Public API responses use `declassifyMcpSecretRedacted` (which always returns `"mcp:redacted"`), while outbound header injection on `/mcp/up/:name` flows strictly through `declassifyMcpSecretToProxyHeader` inside a dedicated egress module.

```quint
pure def declassifyMcpSecretRedacted(t: SecretMcpToken): str = "mcp:redacted"

pure def declassifyMcpSecretToProxyHeader(t: SecretMcpToken): str = t
```

### Pre-flight gate evaluation skips LLM execution with zero tokens on empty exit-zero stdout

`OpsAdmin` or `OpsAgent` may evaluate a pre-flight `gateScript` via `evaluateGate`. Exit code `0` with empty stdout yields `GateSkip` and increments `skippedByGateCount` without invoking an LLM turn; any non-zero exit yields `GateError` and increments `gateErrorCount` without invoking an LLM turn; only exit code `0` with non-empty stdout yields `GatePass` and increments `llmTurnsInvoked`.

```quint
pure def canEvaluateGate(
  s: OpsState,
  by: OpsCaller,
  exitCode: int,
  stdoutNonEmpty: bool
): bool =
  (by == OpsAdmin or by == OpsAgent) and exitCode >= 0

pure def evaluateGate(
  s: OpsState,
  by: OpsCaller,
  exitCode: int,
  stdoutNonEmpty: bool
): OpsState =
  if (classifyGateOutcome(exitCode, stdoutNonEmpty) == GatePass) {
    ...s,
    llmTurnsInvoked: s.llmTurnsInvoked + 1
  } else if (classifyGateOutcome(exitCode, stdoutNonEmpty) == GateSkip) {
    ...s,
    skippedByGateCount: s.skippedByGateCount + 1
  } else {
    ...s,
    gateErrorCount: s.gateErrorCount + 1
  }
```

### Registering a centralized MCP upstream is admin-only and keeps agent environment secret exposure at zero

Only `OpsAdmin` may register an upstream MCP server in the auth proxy via `registerMcpUpstream`. Spawned agent environments never receive upstream tokens, so `agentEnvSecretsExposed` remains `0`.

```quint
pure def canRegisterMcpUpstream(s: OpsState, by: OpsCaller): bool =
  by == OpsAdmin

pure def registerMcpUpstream(s: OpsState, by: OpsCaller): OpsState = {
  ...s,
  mcpUpstreamsCount: s.mcpUpstreamsCount + 1,
  agentEnvSecretsExposed: 0
}
```

### Soft-closing a non-root child session buffers the live PTY for 0 to 300 seconds and supports instant undo before expiry

Only `OpsAdmin` may soft-close an active non-root session with `validUndoCloseGraceSec(graceSec)` via `requestSoftClose`. A zero grace window finalizes immediately and stops the PTY; a positive grace window (`1..300`) enters `ClosePendingUndo` while keeping `ptyAlive == true`. Calling `undoSoftClose` before expiry restores `CloseActive` with the live PTY intact; calling `expireSoftClose` after expiry stops the PTY and enters `CloseFinalized`.

```quint
pure def canRequestSoftClose(s: OpsState, by: OpsCaller, graceSec: int): bool =
  by == OpsAdmin
    and not(s.isRootSession)
    and s.closeState == CloseActive
    and validUndoCloseGraceSec(graceSec)

pure def requestSoftClose(s: OpsState, by: OpsCaller, graceSec: int): OpsState =
  if (graceSec == 0) {
    ...s,
    closeState: CloseFinalized,
    ptyAlive: false,
    undoGraceSec: 0
  } else {
    ...s,
    closeState: ClosePendingUndo,
    ptyAlive: true,
    undoGraceSec: graceSec
  }

pure def canUndoSoftClose(s: OpsState, by: OpsCaller): bool =
  by == OpsAdmin
    and s.closeState == ClosePendingUndo
    and s.ptyAlive

pure def undoSoftClose(s: OpsState, by: OpsCaller): OpsState = {
  ...s,
  closeState: CloseActive,
  ptyAlive: true,
  undoGraceSec: 0,
  undoRestoredCount: s.undoRestoredCount + 1
}

pure def canExpireSoftClose(s: OpsState, by: OpsCaller): bool =
  by == OpsAdmin
    and s.closeState == ClosePendingUndo

pure def expireSoftClose(s: OpsState, by: OpsCaller): OpsState = {
  ...s,
  closeState: CloseFinalized,
  ptyAlive: false,
  undoGraceSec: 0
}
```

### Keep-awake sleep inhibition tracks live working sessions and active wait queues

`OpsAdmin` updates `keepAwakeEnabled`, `workingCount`, and `activeWaitCount` via `updateKeepAwakeActivity`, computing `keepAwakeActive` directly from `shouldKeepAwake(keepEnabled, nextWorking, nextWaits)`. When both `nextWorking` and `nextWaits` reach zero (or when disabled), `keepAwakeActive` is always released to `false`.

```quint
pure def canUpdateKeepAwakeActivity(
  s: OpsState,
  by: OpsCaller,
  keepEnabled: bool,
  nextWorking: int,
  nextWaits: int
): bool =
  by == OpsAdmin and nextWorking >= 0 and nextWaits >= 0

pure def updateKeepAwakeActivity(
  s: OpsState,
  by: OpsCaller,
  keepEnabled: bool,
  nextWorking: int,
  nextWaits: int
): OpsState = {
  ...s,
  keepAwakeEnabled: keepEnabled,
  workingCount: nextWorking,
  activeWaitCount: nextWaits,
  keepAwakeActive: shouldKeepAwake(keepEnabled, nextWorking, nextWaits)
}
```

### Always-resume configuration and triggering stay opt-in and strictly bounded

Only `OpsAdmin` may configure `alwaysResumeEnabled` and `maxResumeAttempts` (`1..5`) via `configureAlwaysResume`. Disabling always-resume clears `resumeAttempts` to `0`. Triggering an auto-resume via `triggerAlwaysResume` requires `isAutoResumeAllowed` and increments `resumeAttempts` up to `maxResumeAttempts`.

```quint
pure def canConfigureAlwaysResume(
  s: OpsState,
  by: OpsCaller,
  resumeEnabled: bool,
  maxAttempts: int
): bool =
  by == OpsAdmin and validMaxResumeAttempts(maxAttempts)

pure def configureAlwaysResume(
  s: OpsState,
  by: OpsCaller,
  resumeEnabled: bool,
  maxAttempts: int
): OpsState = {
  ...s,
  alwaysResumeEnabled: resumeEnabled,
  maxResumeAttempts: maxAttempts,
  resumeAttempts: if (resumeEnabled) (if (s.resumeAttempts > maxAttempts) maxAttempts else s.resumeAttempts) else 0
}

pure def canTriggerAlwaysResume(s: OpsState, by: OpsCaller): bool =
  by == OpsAdmin
    and isAutoResumeAllowed(s.alwaysResumeEnabled, s.resumeAttempts, s.maxResumeAttempts)

pure def triggerAlwaysResume(s: OpsState, by: OpsCaller): OpsState = {
  ...s,
  resumeAttempts: s.resumeAttempts + 1
}
```

### Centralized MCP upstream registration exposes POST /api/mcp/upstreams strictly to admins

```quint
pure val registerMcpUpstreamRoute: Endpoint = {
  method: Post,
  path: "/api/mcp/upstreams",
  does: "registerMcpUpstream",
  as: senderName(OpsAdmin),
  machine: reflected
}
```

### Soft-closing a session exposes DELETE /api/sessions/:id strictly to admins

```quint
pure val softCloseSessionRoute: Endpoint = {
  method: Delete,
  path: "/api/sessions/:id",
  does: "requestSoftClose",
  as: senderName(OpsAdmin),
  machine: reflected
}
```

### Restoring a buffered session exposes POST /api/sessions/:id/undo-close strictly to admins

```quint
pure val undoCloseSessionRoute: Endpoint = {
  method: Post,
  path: "/api/sessions/:id/undo-close",
  does: "undoSoftClose",
  as: senderName(OpsAdmin),
  machine: reflected
}
```

### Keep-awake policy updates expose POST /api/keep-awake strictly to admins

```quint
pure val keepAwakeRoute: Endpoint = {
  method: Post,
  path: "/api/keep-awake",
  does: "updateKeepAwakeActivity",
  as: senderName(OpsAdmin),
  machine: reflected
}
```

### Agent environments never receive MCP secrets, pending undo keeps PTYs alive, keep-awake matches live work, and always-resume stays bounded

At every state, `agentEnvSecretsExposed` stays `0`, all counters stay non-negative, root sessions remain `CloseActive`, any `ClosePendingUndo` session keeps `ptyAlive == true` with a grace period in `1..300`, any `CloseFinalized` session has `ptyAlive == false`, `keepAwakeActive` equals `shouldKeepAwake(keepAwakeEnabled, workingCount, activeWaitCount)`, and `resumeAttempts` remains within `0..maxResumeAttempts` (and `0` whenever `alwaysResumeEnabled` is false).

```quint
pure def alwaysZeroAgentSecretEgress(s: OpsState): bool =
  s.agentEnvSecretsExposed == 0
    and s.llmTurnsInvoked >= 0
    and s.skippedByGateCount >= 0
    and s.gateErrorCount >= 0
    and s.mcpUpstreamsCount >= 0
    and s.undoRestoredCount >= 0

pure def alwaysPendingUndoKeepsPtyAlive(s: OpsState): bool =
  (s.closeState == ClosePendingUndo implies (
    s.ptyAlive and not(s.isRootSession) and s.undoGraceSec > 0 and s.undoGraceSec <= 300
  ))
    and (s.closeState == CloseFinalized implies not(s.ptyAlive))
    and (s.isRootSession implies s.closeState == CloseActive)

pure def alwaysKeepAwakeMatchesActivity(s: OpsState): bool =
  s.workingCount >= 0
    and s.activeWaitCount >= 0
    and s.keepAwakeActive == shouldKeepAwake(s.keepAwakeEnabled, s.workingCount, s.activeWaitCount)

pure def alwaysResumeWithinBounds(s: OpsState): bool =
  validMaxResumeAttempts(s.maxResumeAttempts)
    and s.resumeAttempts >= 0
    and s.resumeAttempts <= s.maxResumeAttempts
    and (not(s.alwaysResumeEnabled) implies s.resumeAttempts == 0)
```

### Gate skips and errors never spend LLM turns, root sessions never close, and counters never decrease

Across every step, `llmTurnsInvoked`, `skippedByGateCount`, `gateErrorCount`, and `undoRestoredCount` never decrease; any step that increments `skippedByGateCount` or `gateErrorCount` leaves `llmTurnsInvoked` unchanged; and any root session remains `CloseActive` with unchanged `ptyAlive`.

```quint
pure def stepZeroTokenSkipNeverInvokesLlm(
  before: OpsState,
  via: str,
  after: OpsState
): bool =
  after.llmTurnsInvoked >= before.llmTurnsInvoked
    and after.skippedByGateCount >= before.skippedByGateCount
    and after.gateErrorCount >= before.gateErrorCount
    and after.undoRestoredCount >= before.undoRestoredCount
    and ((after.skippedByGateCount > before.skippedByGateCount or after.gateErrorCount > before.gateErrorCount)
      implies after.llmTurnsInvoked == before.llmTurnsInvoked)

pure def stepRootNeverCloses(
  before: OpsState,
  via: str,
  after: OpsState
): bool =
  before.isRootSession implies (after.closeState == CloseActive and after.ptyAlive == before.ptyAlive)
```

### Universal laws guarantee gate classification, root-session close protection, idle keep-awake release, and admin-only MCP registration

For all inputs and states, `classifyGateOutcome` maps `(0, false) -> GateSkip`, `(0, true) -> GatePass`, and `exitCode != 0 -> GateError`; root sessions can never soft-close; zero working sessions and zero active waits never keep the machine awake; and neither `OpsAgent` nor `OpsGuest` can register an MCP upstream.

```quint
pure def lawGateClassificationExact(exitCode: int, stdoutNonEmpty: bool): bool =
  (exitCode == 0 and not(stdoutNonEmpty) implies classifyGateOutcome(exitCode, stdoutNonEmpty) == GateSkip)
    and (exitCode == 0 and stdoutNonEmpty implies classifyGateOutcome(exitCode, stdoutNonEmpty) == GatePass)
    and (exitCode != 0 implies classifyGateOutcome(exitCode, stdoutNonEmpty) == GateError)

pure def lawRootSessionNeverSoftCloses(s: OpsState, by: OpsCaller, graceSec: int): bool =
  s.isRootSession implies not(canRequestSoftClose(s, by, graceSec))

pure def lawIdleNeverKeepsAwake(isEnabled: bool): bool =
  not(shouldKeepAwake(isEnabled, 0, 0))

pure def lawOnlyAdminRegistersMcpUpstream(s: OpsState): bool =
  not(canRegisterMcpUpstream(s, OpsAgent)) and not(canRegisterMcpUpstream(s, OpsGuest))
```

### Zero-token skips, passed gates, undone closes, expired closes, active keep-awake, and triggered always-resume states are all reachable

Simulation witnesses that every operational branch is reachable: skipping a gate with zero LLM turns, passing a gate into an LLM turn, restoring a buffered undo-close session, expiring a buffered close into `CloseFinalized`, activating keep-awake during live activity, and triggering an opt-in always-resume attempt.

```quint
pure def sometimesGateSkippedZeroTokens(s: OpsState): bool =
  s.skippedByGateCount >= 1 and s.llmTurnsInvoked == 0

pure def sometimesGatePassed(s: OpsState): bool =
  s.llmTurnsInvoked >= 1

pure def sometimesPendingUndoRestored(s: OpsState): bool =
  s.undoRestoredCount >= 1 and s.closeState == CloseActive and s.ptyAlive

pure def sometimesSoftCloseExpired(s: OpsState): bool =
  s.closeState == CloseFinalized and not(s.ptyAlive)

pure def sometimesKeepAwakeActive(s: OpsState): bool =
  s.keepAwakeActive

pure def sometimesAlwaysResumeTriggered(s: OpsState): bool =
  s.resumeAttempts >= 1
```
