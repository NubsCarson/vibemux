# Control Plane App

The web, desktop, and mobile Control Plane UI models active product surfaces, daemon pairing and connection health, and two mutually exclusive voice workflows (composer speech-to-text dictation vs. two-way Live Voice conversation via Bluebox), with zero mock fallback state.

## Story: Navigate Control Plane panels cleanly across desktop and mobile

> As a developer managing recent AI chats, project workspaces, account quotas, git worktrees, and remote mesh devices across desktop and mobile, I want to switch cleanly between Chats, Workspace, Quotas, Worktrees, and Mesh panels while keeping the active project selected.

### Control plane navigation tracks the active view and selected project

The app exposes five product surfaces (`PanelChats`, `PanelWorkspace`, `PanelQuotas`, `PanelWorktrees`, `PanelMesh`), four daemon connection phases (`ConnUnpaired`, `ConnConnecting`, `ConnLive`, `ConnOffline`), and five voice phases (`VoiceIdle`, `VoiceDictating`, and the three Live Voice phases `VoiceLiveListening`, `VoiceLiveThinking`, and `VoiceLiveSpeaking`). It starts on `PanelWorkspace` with no project selected, unpaired (`ConnUnpaired`), voice idle (`VoiceIdle`), hands-free Live Voice enabled, and no active barge-in interruption. Switching panels requires choosing a different `PanelView`, and selecting a project requires a non-empty, different `projectId`.

```quint
type PanelView = PanelChats | PanelWorkspace | PanelQuotas | PanelWorktrees | PanelMesh
type ConnectionPhase = ConnUnpaired | ConnConnecting | ConnLive | ConnOffline
type VoicePhase = VoiceIdle | VoiceDictating | VoiceLiveListening | VoiceLiveThinking | VoiceLiveSpeaking

type AppState = {
  activePanel: PanelView,
  selectedProjectId: str,
  connection: ConnectionPhase,
  voice: VoicePhase,
  handsFree: bool,
  interrupted: bool
}

pure val initial: AppState = {
  activePanel: PanelWorkspace,
  selectedProjectId: "",
  connection: ConnUnpaired,
  voice: VoiceIdle,
  handsFree: true,
  interrupted: false
}

pure val projectIdValues = Set("", "alpha", "vibemux")
pure val weight_beginConnect = 4
pure val weight_pairSucceeded = 6
pure val weight_startDictate = 4
pure val weight_finishDictate = 6
pure val weight_startLiveVoice = 5
pure val weight_submitVoiceTurn = 6
pure val weight_beginVoiceReply = 6
pure val weight_finishVoiceReply = 6
pure val weight_bargeInVoice = 6

pure def isValidPanel(panel: PanelView): bool =
  panel == PanelChats
    or panel == PanelWorkspace
    or panel == PanelQuotas
    or panel == PanelWorktrees
    or panel == PanelMesh

pure def isValidConnection(connection: ConnectionPhase): bool =
  connection == ConnUnpaired
    or connection == ConnConnecting
    or connection == ConnLive
    or connection == ConnOffline

pure def isValidVoice(voice: VoicePhase): bool =
  voice == VoiceIdle
    or voice == VoiceDictating
    or voice == VoiceLiveListening
    or voice == VoiceLiveThinking
    or voice == VoiceLiveSpeaking

pure def isLiveVoice(voice: VoicePhase): bool =
  voice == VoiceLiveListening
    or voice == VoiceLiveThinking
    or voice == VoiceLiveSpeaking

pure def canSelectPanel(u: AppState, panel: PanelView): bool =
  u.activePanel != panel

pure def selectPanel(u: AppState, panel: PanelView): AppState =
  { ...u, activePanel: panel }

pure def canSelectProject(u: AppState, projectId: str): bool =
  projectId != "" and u.selectedProjectId != projectId

pure def selectProject(u: AppState, projectId: str): AppState =
  { ...u, selectedProjectId: projectId }
```

## Story: Pair with a live daemon and recover cleanly from disconnects

> As a user connecting from desktop, web, or phone over LAN or Tailscale, I want explicit pairing and connection phases (`ConnUnpaired`, `ConnConnecting`, `ConnLive`, `ConnOffline`) so losing connectivity or unpairing immediately resets any active voice mode back to `VoiceIdle`.

### Pairing, reconnecting, losing connectivity, and unpairing keep voice state safe

Connecting (`beginConnect`) is allowed from `ConnUnpaired` or `ConnOffline`, moves to `ConnConnecting`, and keeps `voice` at `VoiceIdle` and `interrupted` at `false`. Completing pairing (`pairSucceeded`) is allowed only from `ConnConnecting` and enters `ConnLive`. Losing connectivity (`connectionLost`) is allowed from `ConnConnecting` or `ConnLive`, moves to `ConnOffline`, and resets `voice` to `VoiceIdle` and `interrupted` to `false`. Unpairing (`unpair`) is allowed from any state except `ConnUnpaired`, moves to `ConnUnpaired`, and resets `voice` to `VoiceIdle` and `interrupted` to `false`.

```quint
pure def canBeginConnect(u: AppState): bool =
  u.connection == ConnUnpaired or u.connection == ConnOffline

pure def beginConnect(u: AppState): AppState =
  { ...u, connection: ConnConnecting, voice: VoiceIdle, interrupted: false }

pure def canPairSucceeded(u: AppState): bool =
  u.connection == ConnConnecting

pure def pairSucceeded(u: AppState): AppState =
  { ...u, connection: ConnLive }

pure def canConnectionLost(u: AppState): bool =
  u.connection == ConnConnecting or u.connection == ConnLive

pure def connectionLost(u: AppState): AppState =
  { ...u, connection: ConnOffline, voice: VoiceIdle, interrupted: false }

pure def canUnpair(u: AppState): bool =
  u.connection != ConnUnpaired

pure def unpair(u: AppState): AppState =
  { ...u, connection: ConnUnpaired, voice: VoiceIdle, interrupted: false }
```

## Story: Separate composer dictation from two-way Live Voice conversation

> As a developer talking to coding agents, I want the Mic control to dictate fast speech-to-text into the composer box only, while the Waveform control runs a distinct two-way Live Voice conversation with spoken Bluebox replies, optional hands-free looping, and instant barge-in interruption.

### Composer dictation runs only from a live idle state and returns to idle

Starting dictation (`startDictate`) requires `ConnLive` and `VoiceIdle`, entering `VoiceDictating` with `interrupted` cleared. Finishing dictation (`finishDictate`) requires `ConnLive` and `VoiceDictating`, returning to `VoiceIdle`.

```quint
pure def canStartDictate(u: AppState): bool =
  u.connection == ConnLive and u.voice == VoiceIdle

pure def startDictate(u: AppState): AppState =
  { ...u, voice: VoiceDictating, interrupted: false }

pure def canFinishDictate(u: AppState): bool =
  u.connection == ConnLive and u.voice == VoiceDictating

pure def finishDictate(u: AppState): AppState =
  { ...u, voice: VoiceIdle, interrupted: false }
```

### Live Voice cycles through listening, thinking, speaking, hands-free return, and instant barge-in

Starting Live Voice (`startLiveVoice`) requires `ConnLive` and `VoiceIdle`, entering `VoiceLiveListening`. Submitting a spoken turn (`submitVoiceTurn`) moves from `VoiceLiveListening` to `VoiceLiveThinking`, and starting the Bluebox spoken reply (`beginVoiceReply`) moves from `VoiceLiveThinking` to `VoiceLiveSpeaking`. Finishing a spoken reply (`finishVoiceReply`) loops back to `VoiceLiveListening` when `handsFree` is `true` or returns to `VoiceIdle` when `handsFree` is `false`. Interrupting a spoken reply (`bargeInVoice`) moves immediately from `VoiceLiveSpeaking` to `VoiceLiveListening` with `interrupted` set to `true`. Stopping voice (`stopVoice`) from any non-idle phase returns to `VoiceIdle` and clears `interrupted`. Setting hands-free (`setHandsFree`) updates `handsFree` whenever the requested flag differs.

```quint
pure def canStartLiveVoice(u: AppState): bool =
  u.connection == ConnLive and u.voice == VoiceIdle

pure def startLiveVoice(u: AppState): AppState =
  { ...u, voice: VoiceLiveListening, interrupted: false }

pure def canSubmitVoiceTurn(u: AppState): bool =
  u.connection == ConnLive and u.voice == VoiceLiveListening

pure def submitVoiceTurn(u: AppState): AppState =
  { ...u, voice: VoiceLiveThinking, interrupted: false }

pure def canBeginVoiceReply(u: AppState): bool =
  u.connection == ConnLive and u.voice == VoiceLiveThinking

pure def beginVoiceReply(u: AppState): AppState =
  { ...u, voice: VoiceLiveSpeaking, interrupted: false }

pure def canFinishVoiceReply(u: AppState): bool =
  u.connection == ConnLive and u.voice == VoiceLiveSpeaking

pure def finishVoiceReply(u: AppState): AppState =
  { ...u, voice: if (u.handsFree) VoiceLiveListening else VoiceIdle, interrupted: false }

pure def canBargeInVoice(u: AppState): bool =
  u.connection == ConnLive and u.voice == VoiceLiveSpeaking

pure def bargeInVoice(u: AppState): AppState =
  { ...u, voice: VoiceLiveListening, interrupted: true }

pure def canStopVoice(u: AppState): bool =
  u.voice != VoiceIdle

pure def stopVoice(u: AppState): AppState =
  { ...u, voice: VoiceIdle, interrupted: false }

pure def canSetHandsFree(u: AppState, handsFree: bool): bool =
  u.handsFree != handsFree

pure def setHandsFree(u: AppState, handsFree: bool): AppState =
  { ...u, handsFree: handsFree }
```

## Story: Guarantee safety invariants and reachable journeys across navigation, connection, and voice

> As a maintainer shipping the Control Plane across web, macOS, and iOS, I want formal invariants and reachability witnesses proved across every transition so active voice always requires a live connection, disconnects reset audio cleanly, barge-in lands in listening, and dictation never collides with Live Voice.

### Active voice always requires a live connection and valid app state

Any non-idle voice phase requires `connection == ConnLive`. The `interrupted` flag is `true` only while in `VoiceLiveListening`. Every state keeps valid `PanelView`, `ConnectionPhase`, and `VoicePhase` values.

```quint
pure def alwaysVoiceRequiresLiveConnection(u: AppState): bool =
  u.voice != VoiceIdle implies u.connection == ConnLive

pure def alwaysInterruptedOnlyWhileListening(u: AppState): bool =
  u.interrupted implies u.voice == VoiceLiveListening

pure def alwaysValidAppState(u: AppState): bool =
  isValidPanel(u.activePanel)
    and isValidConnection(u.connection)
    and isValidVoice(u.voice)
```

### Disconnects reset voice, barge-in enters listening, and voice modes never cross directly

Transitioning into `ConnOffline` or `ConnUnpaired` resets `voice` to `VoiceIdle` and clears `interrupted`. A `bargeInVoice` step always starts from `VoiceLiveSpeaking` and lands in `VoiceLiveListening` with `interrupted` true. No single transition moves directly between `VoiceDictating` and any Live Voice phase.

```quint
pure def stepOfflineResetsVoice(before: AppState, after: AppState): bool =
  (before.connection != after.connection
    and (after.connection == ConnOffline or after.connection == ConnUnpaired)) implies (
    after.voice == VoiceIdle and not(after.interrupted)
  )

pure def stepBargeInEntersListening(before: AppState, via: str, after: AppState): bool =
  via == "bargeInVoice" implies (
    before.voice == VoiceLiveSpeaking
      and after.voice == VoiceLiveListening
      and after.interrupted
  )

pure def stepVoiceModesNeverCrossDirectly(before: AppState, after: AppState): bool =
  (before.voice == VoiceDictating implies not(isLiveVoice(after.voice)))
    and (isLiveVoice(before.voice) implies after.voice != VoiceDictating)
```

### Live voice replies, barge-in, dictation, chats, and mesh navigation with a project are all reachable

Reachable user journeys include speaking a Live Voice reply, interrupting a reply via barge-in, dictating into the composer, visiting Chats while live, and visiting Mesh with a selected project.

```quint
pure def sometimesLiveVoiceReply(u: AppState): bool =
  u.connection == ConnLive and u.voice == VoiceLiveSpeaking

pure def sometimesBargeIn(u: AppState): bool =
  u.connection == ConnLive and u.voice == VoiceLiveListening and u.interrupted

pure def sometimesDictating(u: AppState): bool =
  u.connection == ConnLive and u.voice == VoiceDictating

pure def sometimesVisitedMeshWithProject(u: AppState): bool =
  u.activePanel == PanelMesh and u.selectedProjectId != ""

pure def sometimesVisitedChatsLive(u: AppState): bool =
  u.activePanel == PanelChats and u.connection == ConnLive
```
