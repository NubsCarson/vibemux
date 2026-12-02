# Worktree Lifecycle

## Story: Enforce disk budgets, test-gated auto-merge to develop, and zero-data-loss worktree pruning

> As a developer running parallel agent swarms, I want vibemux to cap worktree disk consumption, auto-merge verified branches into develop, and safely back up any dirty or unpushed worktree before pruning so agents never fill my SSD or lose uncommitted code.

### Worktree state tracks active count, disk floor, verification, and backup SHA

Each worktree transitions across `WtActive`, `WtDirty`, `WtVerified`, `WtMerged`, `WtBackedUp`, and `WtPruned`.

```quint
type WorktreeStatus = WtActive | WtDirty | WtVerified | WtMerged | WtBackedUp | WtPruned
type Worktree = {
  worktreeId: str,
  projectId: str,
  branch: str,
  diskMb: int,
  dirty: bool,
  unpushedCommits: int,
  testsPassed: bool,
  backupSha: str,
  status: WorktreeStatus
}
type WorktreeState = {
  maxActiveWorktrees: int,
  freeDiskMb: int,
  minFreeDiskMb: int,
  worktrees: List[Worktree],
  reclaimedMb: int
}

pure val initial: WorktreeState = {
  maxActiveWorktrees: 4,
  freeDiskMb: 40000,
  minFreeDiskMb: 10000,
  worktrees: List(),
  reclaimedMb: 0
}

pure val worktreeIdValues = Set("", "wt-1", "wt-2")
pure val projectIdValues = Set("", "alpha")
pure val branchValues = Set("", "feat/a", "feat/b")
pure val diskMbValues = Set(0, 1000, 35000)
pure val extraCommitsValues = Set(-1, 1)
pure val backupShaValues = Set("", "abc123def456")

pure def worktreeExists(ws: List[Worktree], id: str): bool =
  ws.some(w => w.worktreeId == id)

pure def activeWorktreeCount(ws: List[Worktree]): int =
  ws.select(w => w.status != WtPruned).length()

pure def isWorktreeDirtyable(ws: List[Worktree], id: str): bool =
  ws.some(w =>
    w.worktreeId == id
      and (w.status == WtActive or w.status == WtDirty or w.status == WtVerified or w.status == WtBackedUp)
  )

pure def isWorktreeCleanable(ws: List[Worktree], id: str): bool =
  ws.some(w => w.worktreeId == id and w.status == WtDirty)

pure def isWorktreeBackupable(ws: List[Worktree], id: str): bool =
  ws.some(w =>
    w.worktreeId == id
      and (w.status == WtActive or w.status == WtDirty or w.status == WtVerified)
  )

pure def isWorktreeVerifiable(ws: List[Worktree], id: str): bool =
  ws.some(w => w.worktreeId == id and w.status == WtActive and not(w.dirty))

pure def isWorktreeAutoMergeable(ws: List[Worktree], id: str): bool =
  ws.some(w => w.worktreeId == id and w.status == WtVerified and w.testsPassed and not(w.dirty))

pure def isWorktreePrunable(ws: List[Worktree], id: str): bool =
  ws.some(w =>
    w.worktreeId == id
      and w.status != WtPruned
      and (
        w.status == WtMerged
          or (w.status == WtBackedUp and w.backupSha != "")
          or (not(w.dirty) and w.unpushedCommits == 0)
      )
  )

pure def worktreeDiskMb(ws: List[Worktree], id: str): int =
  ws.foldl(0, (mb, w) => if (w.worktreeId == id) w.diskMb else mb)
```

### Creating a worktree enforces active worktree cap and minimum free disk space

```quint
pure def canCreateWorktree(
  w: WorktreeState,
  worktreeId: str,
  projectId: str,
  branch: str,
  diskMb: int
): bool =
  worktreeId != ""
    and projectId != ""
    and branch != ""
    and diskMb > 0
    and not(worktreeExists(w.worktrees, worktreeId))
    and activeWorktreeCount(w.worktrees) < w.maxActiveWorktrees
    and w.freeDiskMb - diskMb >= w.minFreeDiskMb

pure def createWorktree(
  w: WorktreeState,
  worktreeId: str,
  projectId: str,
  branch: str,
  diskMb: int
): WorktreeState = {
  val created: Worktree = {
    worktreeId: worktreeId,
    projectId: projectId,
    branch: branch,
    diskMb: diskMb,
    dirty: false,
    unpushedCommits: 0,
    testsPassed: false,
    backupSha: "",
    status: WtActive
  }
  {
    ...w,
    freeDiskMb: w.freeDiskMb - diskMb,
    worktrees: w.worktrees.append(created)
  }
}
```

### Uncommitted edits or unpushed commits clear prior verification

Marking a worktree dirty sets `status` to `WtDirty`, clears prior `testsPassed` and any stale `backupSha`, and increments `unpushedCommits`.

```quint
pure def canMarkWorktreeDirty(w: WorktreeState, worktreeId: str, extraCommits: int): bool =
  extraCommits >= 0 and isWorktreeDirtyable(w.worktrees, worktreeId)

pure def markWorktreeDirty(w: WorktreeState, worktreeId: str, extraCommits: int): WorktreeState = {
  val nextWts = w.worktrees.listMap(wt =>
    if (wt.worktreeId == worktreeId)
      {
        ...wt,
        dirty: true,
        unpushedCommits: wt.unpushedCommits + extraCommits,
        testsPassed: false,
        backupSha: "",
        status: WtDirty
      }
    else wt
  )
  { ...w, worktrees: nextWts }
}
```

### Dirty worktrees whose edits are committed or reverted return to active clean state

When a `WtDirty` worktree is reconciled as clean with zero unpushed commits, `markWorktreeClean` resets `dirty` to `false`, `unpushedCommits` to 0, clears stale verification/backup flags, and returns `status` to `WtActive`.

```quint
pure def canMarkWorktreeClean(w: WorktreeState, worktreeId: str): bool =
  isWorktreeCleanable(w.worktrees, worktreeId)

pure def markWorktreeClean(w: WorktreeState, worktreeId: str): WorktreeState = {
  val nextWts = w.worktrees.listMap(wt =>
    if (wt.worktreeId == worktreeId)
      {
        ...wt,
        dirty: false,
        unpushedCommits: 0,
        testsPassed: false,
        backupSha: "",
        status: WtActive
      }
    else wt
  )
  { ...w, worktrees: nextWts }
}
```

### Verification marks a clean worktree eligible for auto-merge to develop

```quint
pure def canRecordVerification(w: WorktreeState, worktreeId: str, passed: bool): bool =
  isWorktreeVerifiable(w.worktrees, worktreeId)

pure def recordVerification(w: WorktreeState, worktreeId: str, passed: bool): WorktreeState = {
  val nextWts = w.worktrees.listMap(wt =>
    if (wt.worktreeId == worktreeId)
      {
        ...wt,
        testsPassed: passed,
        status: if (passed) WtVerified else WtActive
      }
    else wt
  )
  { ...w, worktrees: nextWts }
}

pure def canAutoMergeToDevelop(w: WorktreeState, worktreeId: str): bool =
  isWorktreeAutoMergeable(w.worktrees, worktreeId)

pure def autoMergeToDevelop(w: WorktreeState, worktreeId: str): WorktreeState = {
  val nextWts = w.worktrees.listMap(wt =>
    if (wt.worktreeId == worktreeId)
      { ...wt, status: WtMerged, unpushedCommits: 0 }
    else wt
  )
  { ...w, worktrees: nextWts }
}
```

### Dirty or stale worktrees must record a verified backup SHA before pruning

```quint
pure def canRecordSafeBackup(w: WorktreeState, worktreeId: str, backupSha: str): bool =
  backupSha != "" and isWorktreeBackupable(w.worktrees, worktreeId)

pure def recordSafeBackup(w: WorktreeState, worktreeId: str, backupSha: str): WorktreeState = {
  val nextWts = w.worktrees.listMap(wt =>
    if (wt.worktreeId == worktreeId)
      { ...wt, backupSha: backupSha, status: WtBackedUp }
    else wt
  )
  { ...w, worktrees: nextWts }
}
```

### Pruning reclaims disk space only when zero uncommitted or unpushed data can be lost

```quint
pure def canPruneWorktree(w: WorktreeState, worktreeId: str): bool =
  isWorktreePrunable(w.worktrees, worktreeId)

pure def pruneWorktree(w: WorktreeState, worktreeId: str): WorktreeState = {
  val reclaimed = worktreeDiskMb(w.worktrees, worktreeId)
  val nextWts = w.worktrees.listMap(wt =>
    if (wt.worktreeId == worktreeId) { ...wt, status: WtPruned }
    else wt
  )
  {
    ...w,
    freeDiskMb: w.freeDiskMb + reclaimed,
    reclaimedMb: w.reclaimedMb + reclaimed,
    worktrees: nextWts
  }
}
```

### Disk floor, active cap, merged verification, and zero-data-loss pruning always hold

```quint
pure def alwaysDiskAndBudgetSafe(w: WorktreeState): bool =
  w.freeDiskMb >= w.minFreeDiskMb
    and w.reclaimedMb >= 0
    and activeWorktreeCount(w.worktrees) <= w.maxActiveWorktrees
    and w.worktrees.every(wt =>
      wt.diskMb > 0
        and wt.unpushedCommits >= 0
        and (wt.status == WtDirty implies wt.dirty)
        and (wt.status == WtMerged implies (wt.testsPassed and not(wt.dirty) and wt.unpushedCommits == 0))
        and (wt.status == WtPruned implies (wt.backupSha != "" or (not(wt.dirty) and wt.unpushedCommits == 0)))
    )
```

### Worktree IDs are always unique

Discovered by the proof: without recording that every worktree entry has a distinct `worktreeId`, updating or pruning one worktree could not be proved to preserve active counts, merged verification status, and zero-data-loss pruning invariants.

```quint
pure def alwaysUniqueWorktreeIds(w: WorktreeState): bool =
  w.worktrees.every(a => w.worktrees.select(b => b.worktreeId == a.worktreeId).length() == 1)
```

### Total reclaimed disk space never decreases across steps

```quint
pure def stepReclaimedNeverDecreases(before: WorktreeState, after: WorktreeState): bool =
  after.reclaimedMb >= before.reclaimedMb
```

### Auto-merged pruning and dirty backup-then-prune are both reachable

```quint
pure def sometimesAutoMergedAndPruned(w: WorktreeState): bool =
  w.reclaimedMb > 0 and w.worktrees.some(wt => wt.status == WtPruned and wt.testsPassed)

pure def sometimesDirtyBackedUpAndPruned(w: WorktreeState): bool =
  w.reclaimedMb > 0 and w.worktrees.some(wt => wt.status == WtPruned and wt.dirty and wt.backupSha != "")
```
