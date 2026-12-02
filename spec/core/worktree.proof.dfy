lemma UniqueWorktreeIdsBridge(ws: WorktreeState)
  ensures alwaysUniqueWorktreeIds(ws) <==>
    !(exists a :: a in ws.worktrees && !(|ProofLib.Filter((b: Worktree) => (b.worktreeId == a.worktreeId), ws.worktrees)| == 1))
{}

lemma ActiveCountBridge(xs: seq<Worktree>)
  ensures activeWorktreeCount(xs) == |ProofLib.Filter((w: Worktree) => (!w.status.WtPruned?), xs)|
{}

lemma ActiveCountAppend(xs: seq<Worktree>, added: Worktree)
  ensures activeWorktreeCount(xs + [added]) == activeWorktreeCount(xs) + (if !added.status.WtPruned? then 1 else 0)
{
  ActiveCountBridge(xs);
  ActiveCountBridge(xs + [added]);
  var p := (w: Worktree) => (!w.status.WtPruned?);
  ProofLib.FilterAppend(p, xs, added);
}

lemma FilterLengthImpPointwise<T>(p: T -> bool, xs: seq<T>, ys: seq<T>)
  requires |xs| == |ys|
  requires forall i :: 0 <= i < |xs| ==> (p(ys[i]) ==> p(xs[i]))
  ensures |ProofLib.Filter(p, ys)| <= |ProofLib.Filter(p, xs)|
  decreases |xs|
{
  if |xs| == 0 {
    ProofLib.FilterNil(p, xs);
    ProofLib.FilterNil(p, ys);
  } else {
    ProofLib.FilterCons(p, xs);
    ProofLib.FilterCons(p, ys);
    assert forall i :: 0 <= i < |xs[1..]| ==> xs[1..][i] == xs[i + 1] && ys[1..][i] == ys[i + 1];
    FilterLengthImpPointwise(p, xs[1..], ys[1..]);
  }
}

lemma ActiveCountNonIncreasing(xs: seq<Worktree>, ys: seq<Worktree>)
  requires |xs| == |ys|
  requires forall i :: 0 <= i < |xs| ==> (!ys[i].status.WtPruned? ==> !xs[i].status.WtPruned?)
  ensures activeWorktreeCount(ys) <= activeWorktreeCount(xs)
{
  ActiveCountBridge(xs);
  ActiveCountBridge(ys);
  var p := (w: Worktree) => (!w.status.WtPruned?);
  FilterLengthImpPointwise(p, xs, ys);
}

lemma UniqueWorktreeMatch(ws: WorktreeState, x: Worktree, y: Worktree)
  requires alwaysUniqueWorktreeIds(ws)
  requires x in ws.worktrees && y in ws.worktrees && x.worktreeId == y.worktreeId
  ensures x == y
{
  UniqueWorktreeIdsBridge(ws);
  var i :| 0 <= i < |ws.worktrees| && ws.worktrees[i] == x;
  var j :| 0 <= j < |ws.worktrees| && ws.worktrees[j] == y;
  if i != j {
    var p := (b: Worktree) => (b.worktreeId == x.worktreeId);
    ProofLib.FilterTwo(p, ws.worktrees, i, j);
    assert |ProofLib.Filter(p, ws.worktrees)| == 1;
  }
}

lemma MapPreservesWorktreeIds(ws: WorktreeState, after: WorktreeState)
  requires alwaysUniqueWorktreeIds(ws)
  requires |after.worktrees| == |ws.worktrees|
  requires forall i :: 0 <= i < |ws.worktrees| ==> after.worktrees[i].worktreeId == ws.worktrees[i].worktreeId
  ensures alwaysUniqueWorktreeIds(after)
{
  UniqueWorktreeIdsBridge(ws);
  UniqueWorktreeIdsBridge(after);
  forall a | a in after.worktrees
    ensures |ProofLib.Filter((b: Worktree) => (b.worktreeId == a.worktreeId), after.worktrees)| == 1
  {
    var i :| 0 <= i < |after.worktrees| && after.worktrees[i] == a;
    assert ws.worktrees[i] in ws.worktrees;
    var p := (b: Worktree) => (b.worktreeId == a.worktreeId);
    var q := (b: Worktree) => (b.worktreeId == ws.worktrees[i].worktreeId);
    ProofLib.FilterLengthPointwise(q, p, ws.worktrees, after.worktrees);
  }
}

lemma WorktreeDiskMbFold(xs: seq<Worktree>, id: string, init: int)
  requires init >= 0
  requires forall wt :: wt in xs ==> wt.diskMb > 0
  ensures Std.Collections.Seq.FoldLeft((mb: int, w: Worktree) => (if (w.worktreeId == id) then w.diskMb else mb), init, xs) >= 0
  decreases |xs|
{
  if |xs| > 0 {
    var nextInit := if (xs[0].worktreeId == id) then xs[0].diskMb else init;
    assert xs[0] in xs;
    assert forall wt :: wt in xs[1..] ==> wt in xs;
    WorktreeDiskMbFold(xs[1..], id, nextInit);
  }
}

lemma createWorktree_ensures(w: WorktreeState, worktreeId: string, projectId: string, branch: string, diskMb: int)
  ensures (inv(w) ==> canCreateWorktree(w, worktreeId, projectId, branch, diskMb) ==> alwaysDiskAndBudgetSafe(createWorktree(w, worktreeId, projectId, branch, diskMb)))
  ensures (inv(w) ==> canCreateWorktree(w, worktreeId, projectId, branch, diskMb) ==> alwaysUniqueWorktreeIds(createWorktree(w, worktreeId, projectId, branch, diskMb)))
  ensures (inv(w) ==> canCreateWorktree(w, worktreeId, projectId, branch, diskMb) ==> stepReclaimedNeverDecreases(w, createWorktree(w, worktreeId, projectId, branch, diskMb)))
{
  if inv(w) && canCreateWorktree(w, worktreeId, projectId, branch, diskMb) {
    var after := createWorktree(w, worktreeId, projectId, branch, diskMb);
    var created := Worktree(worktreeId, projectId, branch, diskMb, false, 0, false, "", WorktreeStatus.WtActive);
    assert after.worktrees == w.worktrees + [created];
    ActiveCountAppend(w.worktrees, created);
    UniqueWorktreeIdsBridge(w);
    UniqueWorktreeIdsBridge(after);
    forall a | a in after.worktrees
      ensures |ProofLib.Filter((b: Worktree) => (b.worktreeId == a.worktreeId), after.worktrees)| == 1
    {
      var p := (b: Worktree) => (b.worktreeId == a.worktreeId);
      ProofLib.FilterAppend(p, w.worktrees, created);
      if a == created {
        ProofLib.FilterNone(p, w.worktrees);
      } else {
        assert a in w.worktrees;
        assert a.worktreeId != worktreeId;
      }
    }
  }
}

lemma markWorktreeDirty_ensures(w: WorktreeState, worktreeId: string, extraCommits: int)
  ensures (inv(w) ==> canMarkWorktreeDirty(w, worktreeId, extraCommits) ==> alwaysDiskAndBudgetSafe(markWorktreeDirty(w, worktreeId, extraCommits)))
  ensures (inv(w) ==> canMarkWorktreeDirty(w, worktreeId, extraCommits) ==> alwaysUniqueWorktreeIds(markWorktreeDirty(w, worktreeId, extraCommits)))
  ensures (inv(w) ==> canMarkWorktreeDirty(w, worktreeId, extraCommits) ==> stepReclaimedNeverDecreases(w, markWorktreeDirty(w, worktreeId, extraCommits)))
{
  if inv(w) && canMarkWorktreeDirty(w, worktreeId, extraCommits) {
    var after := markWorktreeDirty(w, worktreeId, extraCommits);
    MapPreservesWorktreeIds(w, after);
    var matched :| matched in w.worktrees && matched.worktreeId == worktreeId && (matched.status.WtActive? || matched.status.WtDirty? || matched.status.WtVerified? || matched.status.WtBackedUp?);
    forall i | 0 <= i < |w.worktrees|
      ensures !after.worktrees[i].status.WtPruned? ==> !w.worktrees[i].status.WtPruned?
    {
      assert w.worktrees[i] in w.worktrees;
      if w.worktrees[i].worktreeId == worktreeId {
        UniqueWorktreeMatch(w, w.worktrees[i], matched);
      }
    }
    ActiveCountNonIncreasing(w.worktrees, after.worktrees);
  }
}

lemma markWorktreeClean_ensures(w: WorktreeState, worktreeId: string)
  ensures (inv(w) ==> canMarkWorktreeClean(w, worktreeId) ==> alwaysDiskAndBudgetSafe(markWorktreeClean(w, worktreeId)))
  ensures (inv(w) ==> canMarkWorktreeClean(w, worktreeId) ==> alwaysUniqueWorktreeIds(markWorktreeClean(w, worktreeId)))
  ensures (inv(w) ==> canMarkWorktreeClean(w, worktreeId) ==> stepReclaimedNeverDecreases(w, markWorktreeClean(w, worktreeId)))
{
  if inv(w) && canMarkWorktreeClean(w, worktreeId) {
    var after := markWorktreeClean(w, worktreeId);
    MapPreservesWorktreeIds(w, after);
    var matched :| matched in w.worktrees && matched.worktreeId == worktreeId && matched.status.WtDirty?;
    forall i | 0 <= i < |w.worktrees|
      ensures !after.worktrees[i].status.WtPruned? ==> !w.worktrees[i].status.WtPruned?
    {
      assert w.worktrees[i] in w.worktrees;
      if w.worktrees[i].worktreeId == worktreeId {
        UniqueWorktreeMatch(w, w.worktrees[i], matched);
      }
    }
    ActiveCountNonIncreasing(w.worktrees, after.worktrees);
  }
}

lemma recordVerification_ensures(w: WorktreeState, worktreeId: string, passed: bool)
  ensures (inv(w) ==> canRecordVerification(w, worktreeId, passed) ==> alwaysDiskAndBudgetSafe(recordVerification(w, worktreeId, passed)))
  ensures (inv(w) ==> canRecordVerification(w, worktreeId, passed) ==> alwaysUniqueWorktreeIds(recordVerification(w, worktreeId, passed)))
  ensures (inv(w) ==> canRecordVerification(w, worktreeId, passed) ==> stepReclaimedNeverDecreases(w, recordVerification(w, worktreeId, passed)))
{
  if inv(w) && canRecordVerification(w, worktreeId, passed) {
    var after := recordVerification(w, worktreeId, passed);
    MapPreservesWorktreeIds(w, after);
    var matched :| matched in w.worktrees && matched.worktreeId == worktreeId && matched.status.WtActive? && !matched.dirty;
    forall i | 0 <= i < |w.worktrees|
      ensures !after.worktrees[i].status.WtPruned? ==> !w.worktrees[i].status.WtPruned?
    {
      assert w.worktrees[i] in w.worktrees;
      if w.worktrees[i].worktreeId == worktreeId {
        UniqueWorktreeMatch(w, w.worktrees[i], matched);
      }
    }
    ActiveCountNonIncreasing(w.worktrees, after.worktrees);
  }
}

lemma autoMergeToDevelop_ensures(w: WorktreeState, worktreeId: string)
  ensures (inv(w) ==> canAutoMergeToDevelop(w, worktreeId) ==> alwaysDiskAndBudgetSafe(autoMergeToDevelop(w, worktreeId)))
  ensures (inv(w) ==> canAutoMergeToDevelop(w, worktreeId) ==> alwaysUniqueWorktreeIds(autoMergeToDevelop(w, worktreeId)))
  ensures (inv(w) ==> canAutoMergeToDevelop(w, worktreeId) ==> stepReclaimedNeverDecreases(w, autoMergeToDevelop(w, worktreeId)))
{
  if inv(w) && canAutoMergeToDevelop(w, worktreeId) {
    var after := autoMergeToDevelop(w, worktreeId);
    MapPreservesWorktreeIds(w, after);
    var matched :| matched in w.worktrees && matched.worktreeId == worktreeId && matched.status.WtVerified? && matched.testsPassed && !matched.dirty;
    forall i | 0 <= i < |w.worktrees|
      ensures !after.worktrees[i].status.WtPruned? ==> !w.worktrees[i].status.WtPruned?
      ensures after.worktrees[i].status.WtMerged? ==> (after.worktrees[i].testsPassed && !after.worktrees[i].dirty && after.worktrees[i].unpushedCommits == 0)
    {
      assert w.worktrees[i] in w.worktrees;
      if w.worktrees[i].worktreeId == worktreeId {
        UniqueWorktreeMatch(w, w.worktrees[i], matched);
      }
    }
    ActiveCountNonIncreasing(w.worktrees, after.worktrees);
  }
}

lemma recordSafeBackup_ensures(w: WorktreeState, worktreeId: string, backupSha: string)
  ensures (inv(w) ==> canRecordSafeBackup(w, worktreeId, backupSha) ==> alwaysDiskAndBudgetSafe(recordSafeBackup(w, worktreeId, backupSha)))
  ensures (inv(w) ==> canRecordSafeBackup(w, worktreeId, backupSha) ==> alwaysUniqueWorktreeIds(recordSafeBackup(w, worktreeId, backupSha)))
  ensures (inv(w) ==> canRecordSafeBackup(w, worktreeId, backupSha) ==> stepReclaimedNeverDecreases(w, recordSafeBackup(w, worktreeId, backupSha)))
{
  if inv(w) && canRecordSafeBackup(w, worktreeId, backupSha) {
    var after := recordSafeBackup(w, worktreeId, backupSha);
    MapPreservesWorktreeIds(w, after);
    var matched :| matched in w.worktrees && matched.worktreeId == worktreeId && (matched.status.WtActive? || matched.status.WtDirty? || matched.status.WtVerified?);
    forall i | 0 <= i < |w.worktrees|
      ensures !after.worktrees[i].status.WtPruned? ==> !w.worktrees[i].status.WtPruned?
    {
      assert w.worktrees[i] in w.worktrees;
      if w.worktrees[i].worktreeId == worktreeId {
        UniqueWorktreeMatch(w, w.worktrees[i], matched);
      }
    }
    ActiveCountNonIncreasing(w.worktrees, after.worktrees);
  }
}

lemma pruneWorktree_ensures(w: WorktreeState, worktreeId: string)
  ensures (inv(w) ==> canPruneWorktree(w, worktreeId) ==> alwaysDiskAndBudgetSafe(pruneWorktree(w, worktreeId)))
  ensures (inv(w) ==> canPruneWorktree(w, worktreeId) ==> alwaysUniqueWorktreeIds(pruneWorktree(w, worktreeId)))
  ensures (inv(w) ==> canPruneWorktree(w, worktreeId) ==> stepReclaimedNeverDecreases(w, pruneWorktree(w, worktreeId)))
{
  if inv(w) && canPruneWorktree(w, worktreeId) {
    var after := pruneWorktree(w, worktreeId);
    MapPreservesWorktreeIds(w, after);
    WorktreeDiskMbFold(w.worktrees, worktreeId, 0);
    var matched :| matched in w.worktrees && matched.worktreeId == worktreeId && !matched.status.WtPruned? && (matched.status.WtMerged? || (matched.status.WtBackedUp? && matched.backupSha != "") || (!matched.dirty && matched.unpushedCommits == 0));
    forall i | 0 <= i < |w.worktrees|
      ensures !after.worktrees[i].status.WtPruned? ==> !w.worktrees[i].status.WtPruned?
      ensures after.worktrees[i].status.WtPruned? ==> (after.worktrees[i].backupSha != "" || (!after.worktrees[i].dirty && after.worktrees[i].unpushedCommits == 0))
    {
      assert w.worktrees[i] in w.worktrees;
      if w.worktrees[i].worktreeId == worktreeId {
        UniqueWorktreeMatch(w, w.worktrees[i], matched);
      }
    }
    ActiveCountNonIncreasing(w.worktrees, after.worktrees);
  }
}
