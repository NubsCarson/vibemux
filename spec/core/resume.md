# Program Resume Protocol (OSC 7577)

## Story: Authenticate, store, clear, and safely execute per-pane OSC 7577 program resume records

> As a developer running long-lived terminal sessions and coding tools across restarts, I want per-pane CSPRNG OSC 7577 tokens, strict MAC and timestamp-window verification that ignores forged or stale reports without altering stored records, rejection clearing on valid-MAC malformed reports, immunity to unauthenticated terminal escape sequences, owner-only trust policy and intentional pane close, and an elevated-root gate so untrusted output or unapproved commands can never execute on restart.

### Resume state tracks token generation, record lifecycle, trust policy, elevation status, and checked execution plans

Each mutation is attributed to an authenticated `ResumeCaller` (`PaneOwner`, `DaemonRuntime`, or `GuestReader`) supplied outside the event payload. Panes start at `tokenGeneration: 1` with `tokenActive: true`, `recordStatus: RecEmpty`, `ownerPid: 0`, `lastAcceptedTime: 0`, `commandTrusted: false`, `cwdInTrustedDir: false`, `isElevatedRoot: false`, `trustMode: TrustDeny`, `allowElevatedOptIn: false`, and zero resume, ignore, and reject counters. A `ResumeExecutionCheck` is valid only when `recordStored`, `commandTrusted`, and `cwdAllowed` all hold, and either `isElevatedRoot` is false or `allowElevatedOptIn` is explicitly enabled.

```quint
import endpoint.* from "../kinds/endpoint"

type ResumeRecordStatus = RecEmpty | RecStored | RecCleared | RecResumed
type ResumeTrustMode = TrustDeny | TrustAllowDir | TrustAllowAll
type ResumeCaller = PaneOwner | DaemonRuntime | GuestReader
type SecretOsc7577Token = str

type ResumeExecutionCheck = {
  recordStored: bool,
  commandTrusted: bool,
  cwdAllowed: bool,
  isElevatedRoot: bool,
  allowElevatedOptIn: bool
}

type ResumeState = {
  tokenGeneration: int,
  tokenActive: bool,
  recordStatus: ResumeRecordStatus,
  ownerPid: int,
  lastAcceptedTime: int,
  commandTrusted: bool,
  cwdInTrustedDir: bool,
  isElevatedRoot: bool,
  trustMode: ResumeTrustMode,
  allowElevatedOptIn: bool,
  resumedCount: int,
  ignoredReports: int,
  rejectedReports: int
}

pure val initial: ResumeState = {
  tokenGeneration: 1,
  tokenActive: true,
  recordStatus: RecEmpty,
  ownerPid: 0,
  lastAcceptedTime: 0,
  commandTrusted: false,
  cwdInTrustedDir: false,
  isElevatedRoot: false,
  trustMode: TrustDeny,
  allowElevatedOptIn: false,
  resumedCount: 0,
  ignoredReports: 0,
  rejectedReports: 0
}

pure val reportPidValues = Set(0, 100, 200)
pure val reportTimeValues = Set(1000, 1005)

pure val checkValues = Set(
  { recordStored: true, commandTrusted: true, cwdAllowed: true, isElevatedRoot: false, allowElevatedOptIn: false },
  { recordStored: true, commandTrusted: true, cwdAllowed: true, isElevatedRoot: false, allowElevatedOptIn: true },
  { recordStored: true, commandTrusted: true, cwdAllowed: true, isElevatedRoot: true, allowElevatedOptIn: true },
  { recordStored: true, commandTrusted: true, cwdAllowed: true, isElevatedRoot: true, allowElevatedOptIn: false },
  { recordStored: true, commandTrusted: false, cwdAllowed: true, isElevatedRoot: false, allowElevatedOptIn: false },
  { recordStored: true, commandTrusted: true, cwdAllowed: false, isElevatedRoot: false, allowElevatedOptIn: false },
  { recordStored: false, commandTrusted: true, cwdAllowed: true, isElevatedRoot: false, allowElevatedOptIn: false }
)

pure def validResumeExecution(check: ResumeExecutionCheck): bool =
  check.recordStored
    and check.commandTrusted
    and check.cwdAllowed
    and (not(check.isElevatedRoot) or check.allowElevatedOptIn)
```

### Per-pane OSC 7577 tokens are branded secrets with redacted display and dedicated PTY-env egress

Each pane's CSPRNG token is typed as a branded `SecretOsc7577Token` and is never stored in `ResumeState`'s public fields, logs, or persisted records. Public diagnostics and UI surfaces use `declassifyTokenRedacted` (which always returns `"osc7577:redacted"`), while whole-secret release for `OSC7577_TOKEN` PTY environment injection and constant-time SHA-256 MAC verification goes strictly through `declassifyToPtyEnv` inside an egress module.

```quint
pure def declassifyTokenRedacted(t: SecretOsc7577Token): str = "osc7577:redacted"

pure def declassifyToPtyEnv(t: SecretOsc7577Token): str = t
```

### Spawning a pane rotates the token generation, clears stale records, and records elevation status

`PaneOwner` or `DaemonRuntime` may spawn a pane via `spawnPane`, incrementing `tokenGeneration`, activating the fresh token (`tokenActive = true`), clearing any stale resume record to `RecEmpty` with zeroed owner and trust flags, and recording whether the pane runs with elevated root privileges.

```quint
pure def canSpawnPane(s: ResumeState, by: ResumeCaller): bool =
  by == PaneOwner or by == DaemonRuntime

pure def spawnPane(s: ResumeState, by: ResumeCaller, elevated: bool): ResumeState = {
  ...s,
  tokenGeneration: s.tokenGeneration + 1,
  tokenActive: true,
  recordStatus: RecEmpty,
  ownerPid: 0,
  lastAcceptedTime: 0,
  commandTrusted: false,
  cwdInTrustedDir: false,
  isElevatedRoot: elevated
}
```

### Receiving OSC 7577 reports strictly separates ignored, rejected, cleared, and stored outcomes

`DaemonRuntime` or `PaneOwner` may deliver an OSC 7577 report while the pane token is active:
- **Rule 1 (Ignore):** If `not(macValid)`, `not(timeInWindow)`, or the report timestamp is older than `lastAcceptedTime` for the active `ownerPid`, increment `ignoredReports` and leave `recordStatus`, `ownerPid`, `lastAcceptedTime`, `commandTrusted`, and `cwdInTrustedDir` untouched.
- **Rule 2 (Reject):** If MAC and time pass but `not(payloadValid)` (syntax, limits, UTF-8/base64, or unsupported `need`), increment `rejectedReports`; if `reportPid > 0`, clear the owner's record to `RecCleared` with `ownerPid = 0`, `commandTrusted = false`, and `cwdInTrustedDir = false`.
- **Rule 3 (Clear):** If MAC, time, and payload pass and `isClear` holds, clear the record to `RecCleared` (`ownerPid = 0`, `commandTrusted = false`, `cwdInTrustedDir = false`) and update `lastAcceptedTime`.
- **Rule 4 (Store):** If MAC, time, and payload pass and `not(isClear)`, store `RecStored` with `ownerPid = reportPid`, `lastAcceptedTime = reportTime`, `commandTrusted = matchedTrustRule`, and `cwdInTrustedDir`.

```quint
pure def canReceiveOsc7577Report(
  s: ResumeState,
  by: ResumeCaller,
  macValid: bool,
  timeInWindow: bool,
  reportPid: int,
  reportTime: int,
  payloadValid: bool,
  isClear: bool,
  matchedTrustRule: bool,
  cwdInTrustedDir: bool
): bool =
  (by == DaemonRuntime or by == PaneOwner)
    and s.tokenActive
    and reportPid >= 0
    and reportTime >= 0
    and (payloadValid implies (reportPid > 0 and reportTime > 0))

pure def receiveOsc7577Report(
  s: ResumeState,
  by: ResumeCaller,
  macValid: bool,
  timeInWindow: bool,
  reportPid: int,
  reportTime: int,
  payloadValid: bool,
  isClear: bool,
  matchedTrustRule: bool,
  cwdInTrustedDir: bool
): ResumeState =
  if (not(macValid) or not(timeInWindow) or (s.ownerPid > 0 and s.ownerPid == reportPid and reportTime < s.lastAcceptedTime)) {
    ...s,
    ignoredReports: s.ignoredReports + 1
  } else if (not(payloadValid)) {
    ...s,
    rejectedReports: s.rejectedReports + 1,
    recordStatus: if (reportPid > 0) RecCleared else s.recordStatus,
    ownerPid: if (reportPid > 0) 0 else s.ownerPid,
    commandTrusted: if (reportPid > 0) false else s.commandTrusted,
    cwdInTrustedDir: if (reportPid > 0) false else s.cwdInTrustedDir
  } else if (isClear) {
    ...s,
    recordStatus: RecCleared,
    ownerPid: 0,
    lastAcceptedTime: reportTime,
    commandTrusted: false,
    cwdInTrustedDir: false
  } else {
    ...s,
    recordStatus: RecStored,
    ownerPid: reportPid,
    lastAcceptedTime: reportTime,
    commandTrusted: matchedTrustRule,
    cwdInTrustedDir: cwdInTrustedDir
  }
```

### Unauthenticated terminal escape sequences never alter resume state

Full resets (RIS), soft resets (DECSTR), alternate-screen switches, display erasures, and OSC 133 prompt marks are not protected by `OSC7577_TOKEN`, so `receiveUnauthenticatedEscape` (`DaemonRuntime`) leaves `recordStatus`, `ownerPid`, `lastAcceptedTime`, `commandTrusted`, `cwdInTrustedDir`, and token state completely unchanged.

```quint
pure def canReceiveUnauthenticatedEscape(s: ResumeState, by: ResumeCaller): bool =
  by == DaemonRuntime

pure def receiveUnauthenticatedEscape(s: ResumeState, by: ResumeCaller): ResumeState =
  s
```

### Trust policy configuration and intentional pane close are restricted to PaneOwner

Only `PaneOwner` may update `trustMode` and `allowElevatedOptIn` via `configureTrustPolicy`, or discard a pane's resume record and deactivate its token via `closePaneIntentionally`. `DaemonRuntime` and `GuestReader` are always refused.

```quint
pure def canConfigureTrustPolicy(
  s: ResumeState,
  by: ResumeCaller,
  nextTrustMode: ResumeTrustMode,
  allowElevated: bool
): bool =
  by == PaneOwner

pure def configureTrustPolicy(
  s: ResumeState,
  by: ResumeCaller,
  nextTrustMode: ResumeTrustMode,
  allowElevated: bool
): ResumeState = {
  ...s,
  trustMode: nextTrustMode,
  allowElevatedOptIn: allowElevated
}

pure def canClosePaneIntentionally(s: ResumeState, by: ResumeCaller): bool =
  by == PaneOwner

pure def closePaneIntentionally(s: ResumeState, by: ResumeCaller): ResumeState = {
  ...s,
  recordStatus: RecEmpty,
  ownerPid: 0,
  commandTrusted: false,
  cwdInTrustedDir: false,
  tokenActive: false
}
```

### Executing resume on restart enforces trust policy, elevation gate, and token rotation

`DaemonRuntime` or `PaneOwner` may execute a stored resume record on restart only when `validResumeExecution(check)` holds and matches live state `s`: `recordStatus == RecStored`, `ownerPid > 0`, `commandTrusted`, the active `trustMode` permits the working directory (`TrustAllowAll`, or `TrustAllowDir` with `cwdInTrustedDir`), and either `not(s.isElevatedRoot)` or `s.allowElevatedOptIn`. Execution transitions to `RecResumed`, increments `resumedCount`, rotates `tokenGeneration + 1`, and activates the new pane token.

```quint
pure def cwdPermitted(s: ResumeState): bool =
  s.trustMode == TrustAllowAll
    or (s.trustMode == TrustAllowDir and s.cwdInTrustedDir)

pure def canExecuteResumeOnRestart(
  s: ResumeState,
  by: ResumeCaller,
  check: ResumeExecutionCheck
): bool =
  (by == DaemonRuntime or by == PaneOwner)
    and validResumeExecution(check)
    and s.recordStatus == RecStored
    and s.ownerPid > 0
    and s.commandTrusted
    and cwdPermitted(s)
    and (not(s.isElevatedRoot) or s.allowElevatedOptIn)
    and check.recordStored == (s.recordStatus == RecStored)
    and check.commandTrusted == s.commandTrusted
    and check.cwdAllowed == cwdPermitted(s)
    and check.isElevatedRoot == s.isElevatedRoot
    and check.allowElevatedOptIn == s.allowElevatedOptIn

pure def executeResumeOnRestart(
  s: ResumeState,
  by: ResumeCaller,
  check: ResumeExecutionCheck
): ResumeState = {
  ...s,
  recordStatus: RecResumed,
  resumedCount: s.resumedCount + 1,
  tokenGeneration: s.tokenGeneration + 1,
  tokenActive: true
}
```

### Configuring resume trust rules exposes PATCH /api/resume/trust-rules strictly to pane owners

```quint
pure val resumePolicyRoute: Endpoint = {
  method: Patch,
  path: "/api/resume/trust-rules",
  does: "configureTrustPolicy",
  as: senderName(PaneOwner),
  machine: reflected
}
```

### Executing a stored resume exposes POST /api/sessions/:id/resume/execute to pane owners

```quint
pure val resumeExecuteRoute: Endpoint = {
  method: Post,
  path: "/api/sessions/:id/resume/execute",
  does: "executeResumeOnRestart",
  as: senderName(PaneOwner),
  machine: reflected
}
```

### Closing a pane intentionally exposes DELETE /api/sessions/:id/resume strictly to pane owners

```quint
pure val closePaneRoute: Endpoint = {
  method: Delete,
  path: "/api/sessions/:id/resume",
  does: "closePaneIntentionally",
  as: senderName(PaneOwner),
  machine: reflected
}
```

### Token generations stay positive, empty or cleared records hold no trusted command, and counters stay non-negative

```quint
pure def alwaysTokenGenerationPositive(s: ResumeState): bool =
  s.tokenGeneration >= 1

pure def alwaysEmptyOrClearedHasNoTrustedCommand(s: ResumeState): bool =
  ((s.recordStatus == RecEmpty or s.recordStatus == RecCleared)
    implies (s.ownerPid == 0 and not(s.commandTrusted) and not(s.cwdInTrustedDir)))
    and (s.recordStatus == RecStored implies (s.ownerPid > 0 and s.tokenActive))

pure def alwaysCountsNonNegative(s: ResumeState): bool =
  s.ownerPid >= 0
    and s.lastAcceptedTime >= 0
    and s.resumedCount >= 0
    and s.ignoredReports >= 0
    and s.rejectedReports >= 0
```

### Failed MAC or time reports and unauthenticated escapes never alter records, rejections clear owner records, and resume enforces trust and elevation gates

```quint
pure def stepFailedMacOrTimeNeverAltersRecord(
  before: ResumeState,
  via: str,
  after: ResumeState
): bool =
  after.ignoredReports >= before.ignoredReports
    and ((after.ignoredReports > before.ignoredReports) implies (
      via == "receiveOsc7577Report"
        and after.ignoredReports == before.ignoredReports + 1
        and after.rejectedReports == before.rejectedReports
        and after.recordStatus == before.recordStatus
        and after.ownerPid == before.ownerPid
        and after.lastAcceptedTime == before.lastAcceptedTime
        and after.commandTrusted == before.commandTrusted
        and after.cwdInTrustedDir == before.cwdInTrustedDir
    ))

pure def stepUnauthenticatedEscapeNeverClearsRecord(
  before: ResumeState,
  via: str,
  after: ResumeState
): bool =
  via == "receiveUnauthenticatedEscape" implies (
    after.recordStatus == before.recordStatus
      and after.ownerPid == before.ownerPid
      and after.lastAcceptedTime == before.lastAcceptedTime
      and after.commandTrusted == before.commandTrusted
      and after.cwdInTrustedDir == before.cwdInTrustedDir
      and after.tokenGeneration == before.tokenGeneration
      and after.tokenActive == before.tokenActive
  )

pure def stepResumeRequiresTrustAndElevationGate(
  before: ResumeState,
  via: str,
  after: ResumeState
): bool =
  after.resumedCount >= before.resumedCount
    and after.tokenGeneration >= before.tokenGeneration
    and ((after.resumedCount != before.resumedCount or (after.recordStatus == RecResumed and before.recordStatus != RecResumed)) implies (
      via == "executeResumeOnRestart"
        and before.recordStatus == RecStored
        and before.ownerPid > 0
        and before.commandTrusted
        and cwdPermitted(before)
        and (not(before.isElevatedRoot) or before.allowElevatedOptIn)
        and after.recordStatus == RecResumed
        and after.resumedCount == before.resumedCount + 1
        and after.tokenGeneration == before.tokenGeneration + 1
        and after.tokenActive
    ))

pure def stepRejectedValidMacClearsOwnerRecord(
  before: ResumeState,
  via: str,
  after: ResumeState
): bool =
  after.rejectedReports >= before.rejectedReports
    and ((after.rejectedReports > before.rejectedReports) implies (
      via == "receiveOsc7577Report"
        and after.rejectedReports == before.rejectedReports + 1
        and after.ignoredReports == before.ignoredReports
        and (
          (after.recordStatus == RecCleared
            and after.ownerPid == 0
            and not(after.commandTrusted)
            and not(after.cwdInTrustedDir))
          or (after.recordStatus == before.recordStatus
            and after.ownerPid == before.ownerPid
            and after.commandTrusted == before.commandTrusted
            and after.cwdInTrustedDir == before.cwdInTrustedDir)
        )
    ))
```

### Universal laws block untrusted or root execution, enforce caller roles, and guarantee owner record clearing on valid-MAC rejections

```quint
pure def lawValidResumeExecutionBlocksUntrustedOrRoot(check: ResumeExecutionCheck): bool =
  validResumeExecution(check) implies (
    check.recordStored
      and check.commandTrusted
      and check.cwdAllowed
      and (not(check.isElevatedRoot) or check.allowElevatedOptIn)
  )

pure def lawElevatedRootBlockedWithoutOptIn(
  s: ResumeState,
  by: ResumeCaller,
  check: ResumeExecutionCheck
): bool =
  (s.isElevatedRoot and not(s.allowElevatedOptIn))
    implies not(canExecuteResumeOnRestart(s, by, check))

pure def lawOnlyPaneOwnerConfiguresPolicyOrClosesPane(
  s: ResumeState,
  nextTrustMode: ResumeTrustMode,
  allowElevated: bool
): bool =
  not(canConfigureTrustPolicy(s, DaemonRuntime, nextTrustMode, allowElevated))
    and not(canConfigureTrustPolicy(s, GuestReader, nextTrustMode, allowElevated))
    and not(canClosePaneIntentionally(s, DaemonRuntime))
    and not(canClosePaneIntentionally(s, GuestReader))

pure def lawRejectedValidMacWithOwnerPidClearsRecord(
  s: ResumeState,
  by: ResumeCaller,
  reportPid: int,
  reportTime: int,
  isClear: bool,
  matchedTrustRule: bool,
  cwdInTrustedDir: bool
): bool =
  (canReceiveOsc7577Report(s, by, true, true, reportPid, reportTime, false, isClear, matchedTrustRule, cwdInTrustedDir)
    and reportPid > 0
    and not(s.ownerPid > 0 and s.ownerPid == reportPid and reportTime < s.lastAcceptedTime))
    implies (
      receiveOsc7577Report(s, by, true, true, reportPid, reportTime, false, isClear, matchedTrustRule, cwdInTrustedDir).recordStatus == RecCleared
        and receiveOsc7577Report(s, by, true, true, reportPid, reportTime, false, isClear, matchedTrustRule, cwdInTrustedDir).ownerPid == 0
        and not(receiveOsc7577Report(s, by, true, true, reportPid, reportTime, false, isClear, matchedTrustRule, cwdInTrustedDir).commandTrusted)
        and not(receiveOsc7577Report(s, by, true, true, reportPid, reportTime, false, isClear, matchedTrustRule, cwdInTrustedDir).cwdInTrustedDir)
    )
```

### Storing and resuming records, ignoring invalid MACs, rejecting malformed valid-MAC reports, explicit clear reports, and root-blocked states are all reachable

```quint
pure def sometimesRecordStoredAndResumed(s: ResumeState): bool =
  s.recordStatus == RecResumed
    and s.resumedCount > 0
    and s.tokenGeneration > 1

pure def sometimesInvalidMacIgnoredPreservingRecord(s: ResumeState): bool =
  s.ignoredReports > 0
    and s.recordStatus == RecStored
    and s.ownerPid > 0

pure def sometimesMalformedValidMacRejectedAndCleared(s: ResumeState): bool =
  s.rejectedReports > 0
    and s.recordStatus == RecCleared
    and s.ownerPid == 0

pure def sometimesClearReportRemovedRecord(s: ResumeState): bool =
  s.rejectedReports == 0
    and s.recordStatus == RecCleared
    and s.lastAcceptedTime > 0

pure def sometimesElevatedRootBlockedUnlessOptIn(s: ResumeState): bool =
  s.isElevatedRoot
    and not(s.allowElevatedOptIn)
    and s.recordStatus == RecStored
    and s.commandTrusted
```
