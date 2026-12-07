# Agent Status, Turn Tracking, Approval Gates, Peek, and Voice Engine

## Story: Orchestrate unified OSC 7501 agent status, monotonic turn tracking, owner-only approval gates, peek, and local voice selection

> As a developer supervising coding agents and sub-agents across desktop and mobile, I want unified OSC 7501 run-state tracking with monotonic turn bumps whenever an agent leaves working, owner-only human approval gates with checked response inputs, wait evaluation, peek toggles, bounded child-busy tracking, and checked local voice engine selection so no peer agent can approve human gates or select an unavailable local voice engine.

### Agent status state tracks run lifecycle, monotonic turns, pending approvals, wait evaluation, peek, and voice dictation

Each mutation is attributed to an authenticated `CallerRole` (`SessionOwner`, `PeerAgent`, or `ReadOnlyObserver`). Agents start in `AgentIdle` with `BlockNone`, zero progress and turn counters, `detachedHolderAlive: true`, `peekOpen: false`, `lastWaitEnded: false`, no pending approval, `VoiceNative` selected with `hexAvailable: false`, and zero dictation counts. An `ApprovalResponseInput` is valid only when `approvalId > 0` and approvals never carry denial feedback. A `VoiceSelection` is valid only when `VoiceHexLocal` is chosen while `hexAvailable` holds.

```quint
import endpoint.* from "../kinds/endpoint"

type AgentRunState = AgentIdle | AgentWorking | AgentBlocked | AgentDone | AgentError
type BlockedKind = BlockNone | BlockPermission | BlockQuestion | BlockAuth
type ApprovalDecision = ApproveAction | DenyAction | AnswerPrompt
type CallerRole = SessionOwner | PeerAgent | ReadOnlyObserver
type VoiceEngine = VoiceNative | VoiceHexLocal | VoiceBluebox

type ApprovalResponseInput = {
  approvalId: int,
  decision: ApprovalDecision,
  hasFeedback: bool
}

type VoiceSelection = {
  engine: VoiceEngine,
  hexAvailable: bool
}

type AgentStatusState = {
  runState: AgentRunState,
  blockedKind: BlockedKind,
  progress: int,
  turn: int,
  childBusyCount: int,
  peekOpen: bool,
  detachedHolderAlive: bool,
  lastWaitEnded: bool,
  pendingApprovalId: int,
  resolvedApprovals: int,
  lastApprovalFeedback: bool,
  voiceEngine: VoiceEngine,
  hexAvailable: bool,
  vocabCount: int,
  historyCount: int
}

pure val initial: AgentStatusState = {
  runState: AgentIdle,
  blockedKind: BlockNone,
  progress: 0,
  turn: 0,
  childBusyCount: 0,
  peekOpen: false,
  detachedHolderAlive: true,
  lastWaitEnded: false,
  pendingApprovalId: 0,
  resolvedApprovals: 0,
  lastApprovalFeedback: false,
  voiceEngine: VoiceNative,
  hexAvailable: false,
  vocabCount: 0,
  historyCount: 0
}

pure val progressValues = Set(0, 50, 100, -1, 101)

pure val responseValues = Set(
  { approvalId: 1, decision: ApproveAction, hasFeedback: false },
  { approvalId: 2, decision: ApproveAction, hasFeedback: false },
  { approvalId: 3, decision: ApproveAction, hasFeedback: false },
  { approvalId: 1, decision: DenyAction, hasFeedback: true },
  { approvalId: 2, decision: DenyAction, hasFeedback: true },
  { approvalId: 3, decision: DenyAction, hasFeedback: true },
  { approvalId: 1, decision: AnswerPrompt, hasFeedback: true },
  { approvalId: 1, decision: ApproveAction, hasFeedback: true },
  { approvalId: 0, decision: DenyAction, hasFeedback: false }
)

pure val afterTurnValues = Set(0, 1, 2)
pure val deltaBusyValues = Set(-1, 1)

pure val selectionValues = Set(
  { engine: VoiceNative, hexAvailable: false },
  { engine: VoiceHexLocal, hexAvailable: true },
  { engine: VoiceHexLocal, hexAvailable: false },
  { engine: VoiceBluebox, hexAvailable: false }
)

pure val vocabDeltaValues = Set(0, 1, 10, -1)

pure def validApprovalResponse(response: ApprovalResponseInput): bool =
  response.approvalId > 0
    and (response.decision != ApproveAction or not(response.hasFeedback))

pure def validVoiceSelection(selection: VoiceSelection): bool =
  selection.engine != VoiceHexLocal or selection.hexAvailable
```

### Reporting OSC 7501 status enforces blocked-kind coupling and bumps turn strictly when leaving working

`SessionOwner` and `PeerAgent` may report status updates with `progress` in `0..100` where `nextState == AgentBlocked` holds if and only if `kind != BlockNone`. Every transition out of `AgentWorking` increments `turn` by exactly one. Entering `AgentBlocked` assigns a positive `pendingApprovalId` (preserving an existing pending ID or assigning `s.turn + 1`), while any non-blocked state clears `pendingApprovalId` to `0`.

```quint
pure def canReportStatus(
  s: AgentStatusState,
  by: CallerRole,
  nextState: AgentRunState,
  kind: BlockedKind,
  progress: int
): bool =
  (by == SessionOwner or by == PeerAgent)
    and progress >= 0
    and progress <= 100
    and ((nextState == AgentBlocked) == (kind != BlockNone))

pure def reportStatus(
  s: AgentStatusState,
  by: CallerRole,
  nextState: AgentRunState,
  kind: BlockedKind,
  progress: int
): AgentStatusState = {
  ...s,
  runState: nextState,
  blockedKind: kind,
  progress: progress,
  turn: if (s.runState == AgentWorking and nextState != AgentWorking) s.turn + 1 else s.turn,
  pendingApprovalId: if (nextState == AgentBlocked) (if (s.pendingApprovalId > 0) s.pendingApprovalId else s.turn + 1) else 0
}
```

### Sending a prompt put moves a live non-blocked session into working

`SessionOwner` and `PeerAgent` may send a prompt via `sendPromptPut` only while `detachedHolderAlive` holds and the agent is not `AgentBlocked`. The session enters `AgentWorking` with `BlockNone` and `pendingApprovalId = 0`.

```quint
pure def canSendPromptPut(s: AgentStatusState, by: CallerRole): bool =
  (by == SessionOwner or by == PeerAgent)
    and s.detachedHolderAlive
    and s.runState != AgentBlocked

pure def sendPromptPut(s: AgentStatusState, by: CallerRole): AgentStatusState = {
  ...s,
  runState: AgentWorking,
  blockedKind: BlockNone,
  pendingApprovalId: 0
}
```

### Only the session owner can resolve pending human approval gates

`respondApproval` is strictly restricted to `SessionOwner` (`PeerAgent` and `ReadOnlyObserver` are always refused). It requires the agent to be `AgentBlocked` with a positive `pendingApprovalId` and a valid `ApprovalResponseInput` matching `s.pendingApprovalId`. Approving or answering resumes `AgentWorking`, while denying returns to `AgentIdle`; all resolutions clear `blockedKind` and `pendingApprovalId`, increment `resolvedApprovals`, and record `lastApprovalFeedback`.

```quint
pure def canRespondApproval(
  s: AgentStatusState,
  by: CallerRole,
  response: ApprovalResponseInput
): bool =
  by == SessionOwner
    and s.runState == AgentBlocked
    and s.pendingApprovalId > 0
    and validApprovalResponse(response)
    and response.approvalId == s.pendingApprovalId

pure def respondApproval(
  s: AgentStatusState,
  by: CallerRole,
  response: ApprovalResponseInput
): AgentStatusState = {
  ...s,
  runState: if (response.decision == DenyAction) AgentIdle else AgentWorking,
  blockedKind: BlockNone,
  pendingApprovalId: 0,
  resolvedApprovals: s.resolvedApprovals + 1,
  lastApprovalFeedback: response.hasFeedback
}
```

### Evaluating wait checks whether the current turn already ended or children are idle

`SessionOwner` and `PeerAgent` may evaluate a wait with a non-negative `afterTurn` and `waitChildren` flag. The wait ends immediately when the agent is not `AgentWorking`, `afterTurn < s.turn`, or `waitChildren` is requested while `childBusyCount == 0`.

```quint
pure def canEvaluateWait(
  s: AgentStatusState,
  by: CallerRole,
  afterTurn: int,
  waitChildren: bool
): bool =
  (by == SessionOwner or by == PeerAgent)
    and afterTurn >= 0

pure def evaluateWait(
  s: AgentStatusState,
  by: CallerRole,
  afterTurn: int,
  waitChildren: bool
): AgentStatusState = {
  ...s,
  lastWaitEnded: (s.runState != AgentWorking)
    or (afterTurn < s.turn)
    or (waitChildren and s.childBusyCount == 0)
}
```

### Owner peek toggle and bounded child-busy tracking

Only `SessionOwner` may toggle `peekOpen`. `SessionOwner` and `PeerAgent` may adjust `childBusyCount` within `0..64`.

```quint
pure def canTogglePeek(s: AgentStatusState, by: CallerRole, open: bool): bool =
  by == SessionOwner
    and open != s.peekOpen

pure def togglePeek(s: AgentStatusState, by: CallerRole, open: bool): AgentStatusState = {
  ...s,
  peekOpen: open
}

pure def canUpdateChildBusy(s: AgentStatusState, by: CallerRole, deltaBusy: int): bool =
  (by == SessionOwner or by == PeerAgent)
    and deltaBusy != 0
    and s.childBusyCount + deltaBusy >= 0
    and s.childBusyCount + deltaBusy <= 64

pure def updateChildBusy(s: AgentStatusState, by: CallerRole, deltaBusy: int): AgentStatusState = {
  ...s,
  childBusyCount: s.childBusyCount + deltaBusy
}
```

### Owner-only voice engine selection and bounded dictation history

Only `SessionOwner` may select a voice engine via a checked `VoiceSelection` (proving `VoiceHexLocal` can never be selected when `hexAvailable` is false) and record dictation entries within `vocabCount <= 500` and `historyCount <= 200`.

```quint
pure def canSelectVoiceEngine(
  s: AgentStatusState,
  by: CallerRole,
  selection: VoiceSelection
): bool =
  by == SessionOwner
    and validVoiceSelection(selection)

pure def selectVoiceEngine(
  s: AgentStatusState,
  by: CallerRole,
  selection: VoiceSelection
): AgentStatusState = {
  ...s,
  voiceEngine: selection.engine,
  hexAvailable: selection.hexAvailable
}

pure def canRecordDictation(s: AgentStatusState, by: CallerRole, vocabDelta: int): bool =
  by == SessionOwner
    and vocabDelta >= 0
    and s.vocabCount + vocabDelta <= 500
    and s.historyCount < 200

pure def recordDictation(s: AgentStatusState, by: CallerRole, vocabDelta: int): AgentStatusState = {
  ...s,
  vocabCount: s.vocabCount + vocabDelta,
  historyCount: s.historyCount + 1
}
```

### Sending a prompt exposes POST /api/sessions/:id/put to session owners

```quint
pure val putRoute: Endpoint = {
  method: Post,
  path: "/api/sessions/:id/put",
  does: "sendPromptPut",
  as: senderName(SessionOwner),
  machine: reflected
}
```

### Evaluating a wait exposes POST /api/sessions/:id/wait to peer agents

```quint
pure val waitRoute: Endpoint = {
  method: Post,
  path: "/api/sessions/:id/wait",
  does: "evaluateWait",
  as: senderName(PeerAgent),
  machine: reflected
}
```

### Responding to an approval exposes POST /api/sessions/:id/approvals/respond strictly to session owners

```quint
pure val respondApprovalRoute: Endpoint = {
  method: Post,
  path: "/api/sessions/:id/approvals/respond",
  does: "respondApproval",
  as: senderName(SessionOwner),
  machine: reflected
}
```

### Toggling peek exposes POST /api/sessions/:id/peek strictly to session owners

```quint
pure val peekRoute: Endpoint = {
  method: Post,
  path: "/api/sessions/:id/peek",
  does: "togglePeek",
  as: senderName(SessionOwner),
  machine: reflected
}
```

### Selecting a voice engine exposes PATCH /api/voice/engine strictly to session owners

```quint
pure val voiceSelectRoute: Endpoint = {
  method: Patch,
  path: "/api/voice/engine",
  does: "selectVoiceEngine",
  as: senderName(SessionOwner),
  machine: reflected
}
```

### Blocked state couples strictly with kind and approval ID, counts stay bounded, and local Hex requires availability

```quint
pure def alwaysBlockedIffHasKindAndApproval(s: AgentStatusState): bool =
  (s.runState == AgentBlocked) == (s.blockedKind != BlockNone and s.pendingApprovalId > 0)
    and (s.runState != AgentBlocked implies (s.blockedKind == BlockNone and s.pendingApprovalId == 0))

pure def alwaysProgressInBounds(s: AgentStatusState): bool =
  s.progress >= 0 and s.progress <= 100

pure def alwaysCountsInBounds(s: AgentStatusState): bool =
  s.turn >= 0
    and s.childBusyCount >= 0
    and s.childBusyCount <= 64
    and s.pendingApprovalId >= 0
    and s.resolvedApprovals >= 0
    and s.vocabCount >= 0
    and s.vocabCount <= 500
    and s.historyCount >= 0
    and s.historyCount <= 200

pure def alwaysHexSelectedImpliesAvailable(s: AgentStatusState): bool =
  s.voiceEngine == VoiceHexLocal implies s.hexAvailable
```

### Turns are monotonic and bump by one strictly when leaving working, and only approval responses resolve gates

```quint
pure def stepTurnMonotonicAndBumpsLeavingWorking(
  before: AgentStatusState,
  via: str,
  after: AgentStatusState
): bool =
  after.turn >= before.turn
    and ((before.runState == AgentWorking and after.runState != AgentWorking) implies after.turn == before.turn + 1)
    and ((not(before.runState == AgentWorking and after.runState != AgentWorking)) implies after.turn == before.turn)

pure def stepOnlyOwnerResolvesApprovals(
  before: AgentStatusState,
  via: str,
  after: AgentStatusState
): bool =
  after.resolvedApprovals >= before.resolvedApprovals
    and ((after.resolvedApprovals != before.resolvedApprovals) implies (
      via == "respondApproval"
        and before.runState == AgentBlocked
        and before.pendingApprovalId > 0
        and after.pendingApprovalId == 0
        and after.blockedKind == BlockNone
        and after.resolvedApprovals == before.resolvedApprovals + 1
    ))
```

### Universal laws hold for checked approval responses, voice selections, and non-owner refusal

```quint
pure def lawApproveNeverCarriesFeedback(response: ApprovalResponseInput): bool =
  (validApprovalResponse(response) and response.decision == ApproveAction)
    implies not(response.hasFeedback)

pure def lawHexLocalRequiresAvailable(selection: VoiceSelection): bool =
  (validVoiceSelection(selection) and selection.engine == VoiceHexLocal)
    implies selection.hexAvailable

pure def lawNonOwnerCannotResolveApproval(
  s: AgentStatusState,
  response: ApprovalResponseInput
): bool =
  not(canRespondApproval(s, PeerAgent, response))
    and not(canRespondApproval(s, ReadOnlyObserver, response))
```

### Approval flows, monotonic turns, Hex voice selection, peek toggle, and done-wait evaluation are all reachable

```quint
pure def sometimesBlockedAndApproved(s: AgentStatusState): bool =
  s.resolvedApprovals > 0 and s.runState == AgentWorking and not(s.lastApprovalFeedback)

pure def sometimesBlockedAndDeniedWithFeedback(s: AgentStatusState): bool =
  s.resolvedApprovals > 0 and s.runState == AgentIdle and s.lastApprovalFeedback

pure def sometimesTurnIncremented(s: AgentStatusState): bool =
  s.turn > 0

pure def sometimesHexVoiceSelected(s: AgentStatusState): bool =
  s.voiceEngine == VoiceHexLocal and s.hexAvailable

pure def sometimesPeekToggled(s: AgentStatusState): bool =
  s.peekOpen

pure def sometimesWaitEndedOnDone(s: AgentStatusState): bool =
  s.runState == AgentDone and s.lastWaitEnded
```
