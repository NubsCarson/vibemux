lemma MapPreservesSessionInvariants(m: MuxState, after: MuxState)
  requires inv(m)
  requires after.projects == m.projects
  requires after.archivedCount >= 0
  requires |after.sessions| == |m.sessions|
  requires forall i :: 0 <= i < |m.sessions| ==>
    after.sessions[i].sessionId == m.sessions[i].sessionId &&
    after.sessions[i].projectId == m.sessions[i].projectId &&
    after.sessions[i].parentSessionId == m.sessions[i].parentSessionId &&
    (after.sessions[i].status.SessionBlocked? ==> after.sessions[i].blockReason != "")
  requires forall i :: 0 <= i < |m.sessions| ==>
    (!m.sessions[i].status.SessionArchived? && projectExists(m.projects, m.sessions[i].sessionId)) ==> !after.sessions[i].status.SessionArchived?
  ensures alwaysProjectsHaveActiveRoot(after)
  ensures alwaysChildrenReferenceProject(after)
  ensures alwaysBlockedSessionHasReason(after)
  ensures alwaysChildrenNeverTakeRootIds(after)
  ensures stepProjectsNeverShrink(m, after)
{
  forall p | p in after.projects
    ensures p.rootSessionId == p.projectId && isSessionActive(after.sessions, p.rootSessionId)
  {
    assert p in m.projects;
    assert isSessionActive(m.sessions, p.rootSessionId);
    var s :| s in m.sessions && s.sessionId == p.rootSessionId && !s.status.SessionArchived?;
    var i :| 0 <= i < |m.sessions| && m.sessions[i] == s;
    assert projectExists(m.projects, m.sessions[i].sessionId);
    assert after.sessions[i] in after.sessions && after.sessions[i].sessionId == p.rootSessionId && !after.sessions[i].status.SessionArchived?;
  }
  forall s | s in after.sessions
    ensures projectExists(after.projects, s.projectId) && (s.parentSessionId == "" || s.parentSessionId == s.projectId)
    ensures !(s.status.SessionBlocked?) || s.blockReason != ""
    ensures s.parentSessionId != "" ==> !projectExists(after.projects, s.sessionId)
  {
    var i :| 0 <= i < |after.sessions| && after.sessions[i] == s;
    assert m.sessions[i] in m.sessions;
  }
}

lemma spawnChildSession_ensures(m: MuxState, sessionId: string, projectId: string, harness: HarnessKind)
  ensures (inv(m) ==> canSpawnChildSession(m, sessionId, projectId, harness) ==> alwaysProjectsHaveActiveRoot(spawnChildSession(m, sessionId, projectId, harness)))
  ensures (inv(m) ==> canSpawnChildSession(m, sessionId, projectId, harness) ==> alwaysChildrenReferenceProject(spawnChildSession(m, sessionId, projectId, harness)))
  ensures (inv(m) ==> canSpawnChildSession(m, sessionId, projectId, harness) ==> alwaysBlockedSessionHasReason(spawnChildSession(m, sessionId, projectId, harness)))
  ensures (inv(m) ==> canSpawnChildSession(m, sessionId, projectId, harness) ==> alwaysChildrenNeverTakeRootIds(spawnChildSession(m, sessionId, projectId, harness)))
  ensures (inv(m) ==> canSpawnChildSession(m, sessionId, projectId, harness) ==> stepProjectsNeverShrink(m, spawnChildSession(m, sessionId, projectId, harness)))
{
  if inv(m) && canSpawnChildSession(m, sessionId, projectId, harness) {
    var after := spawnChildSession(m, sessionId, projectId, harness);
    var child := Session(sessionId, projectId, projectId, harness, SessionStatus.SessionWorking, "");
    assert after.sessions == m.sessions + [child];
    assert !projectExists(m.projects, sessionId) by {
      if projectExists(m.projects, sessionId) {
        var p :| p in m.projects && p.projectId == sessionId;
        assert p.rootSessionId == p.projectId && isSessionActive(m.sessions, p.rootSessionId);
        var r :| r in m.sessions && r.sessionId == p.rootSessionId && !r.status.SessionArchived?;
        assert sessionExists(m.sessions, sessionId);
      }
    }
    forall p | p in after.projects
      ensures p.rootSessionId == p.projectId && isSessionActive(after.sessions, p.rootSessionId)
    {
      assert p in m.projects;
      var r :| r in m.sessions && r.sessionId == p.rootSessionId && !r.status.SessionArchived?;
      assert r in after.sessions;
    }
    forall s | s in after.sessions
      ensures projectExists(after.projects, s.projectId) && (s.parentSessionId == "" || s.parentSessionId == s.projectId)
      ensures !(s.status.SessionBlocked?) || s.blockReason != ""
      ensures s.parentSessionId != "" ==> !projectExists(after.projects, s.sessionId)
    {
      if s != child {
        assert s in m.sessions;
      }
    }
  }
}

lemma reportOscStatus_ensures(m: MuxState, sessionId: string, nextStatus: SessionStatus, blockReason: string)
  ensures (inv(m) ==> canReportOscStatus(m, sessionId, nextStatus, blockReason) ==> alwaysProjectsHaveActiveRoot(reportOscStatus(m, sessionId, nextStatus, blockReason)))
  ensures (inv(m) ==> canReportOscStatus(m, sessionId, nextStatus, blockReason) ==> alwaysChildrenReferenceProject(reportOscStatus(m, sessionId, nextStatus, blockReason)))
  ensures (inv(m) ==> canReportOscStatus(m, sessionId, nextStatus, blockReason) ==> alwaysBlockedSessionHasReason(reportOscStatus(m, sessionId, nextStatus, blockReason)))
  ensures (inv(m) ==> canReportOscStatus(m, sessionId, nextStatus, blockReason) ==> alwaysChildrenNeverTakeRootIds(reportOscStatus(m, sessionId, nextStatus, blockReason)))
  ensures (inv(m) ==> canReportOscStatus(m, sessionId, nextStatus, blockReason) ==> stepProjectsNeverShrink(m, reportOscStatus(m, sessionId, nextStatus, blockReason)))
{
  if inv(m) && canReportOscStatus(m, sessionId, nextStatus, blockReason) {
    var after := reportOscStatus(m, sessionId, nextStatus, blockReason);
    forall i | 0 <= i < |m.sessions|
      ensures after.sessions[i].status.SessionBlocked? ==> after.sessions[i].blockReason != ""
    {
      assert m.sessions[i] in m.sessions;
    }
    MapPreservesSessionInvariants(m, after);
  }
}

lemma archiveSession_ensures(m: MuxState, sessionId: string)
  ensures (inv(m) ==> canArchiveSession(m, sessionId) ==> alwaysProjectsHaveActiveRoot(archiveSession(m, sessionId)))
  ensures (inv(m) ==> canArchiveSession(m, sessionId) ==> alwaysChildrenReferenceProject(archiveSession(m, sessionId)))
  ensures (inv(m) ==> canArchiveSession(m, sessionId) ==> alwaysBlockedSessionHasReason(archiveSession(m, sessionId)))
  ensures (inv(m) ==> canArchiveSession(m, sessionId) ==> alwaysChildrenNeverTakeRootIds(archiveSession(m, sessionId)))
  ensures (inv(m) ==> canArchiveSession(m, sessionId) ==> stepProjectsNeverShrink(m, archiveSession(m, sessionId)))
{
  if inv(m) && canArchiveSession(m, sessionId) {
    var after := archiveSession(m, sessionId);
    var target :| target in m.sessions && target.sessionId == sessionId && target.parentSessionId != "" && (target.status.SessionDone? || target.status.SessionIdle?);
    assert !projectExists(m.projects, sessionId);
    forall i | 0 <= i < |m.sessions|
      ensures after.sessions[i].status.SessionBlocked? ==> after.sessions[i].blockReason != ""
      ensures (!m.sessions[i].status.SessionArchived? && projectExists(m.projects, m.sessions[i].sessionId)) ==> !after.sessions[i].status.SessionArchived?
    {
      assert m.sessions[i] in m.sessions;
    }
    MapPreservesSessionInvariants(m, after);
  }
}

lemma reopenSession_ensures(m: MuxState, sessionId: string)
  ensures (inv(m) ==> canReopenSession(m, sessionId) ==> alwaysProjectsHaveActiveRoot(reopenSession(m, sessionId)))
  ensures (inv(m) ==> canReopenSession(m, sessionId) ==> alwaysChildrenReferenceProject(reopenSession(m, sessionId)))
  ensures (inv(m) ==> canReopenSession(m, sessionId) ==> alwaysBlockedSessionHasReason(reopenSession(m, sessionId)))
  ensures (inv(m) ==> canReopenSession(m, sessionId) ==> alwaysChildrenNeverTakeRootIds(reopenSession(m, sessionId)))
  ensures (inv(m) ==> canReopenSession(m, sessionId) ==> stepProjectsNeverShrink(m, reopenSession(m, sessionId)))
{
  if inv(m) && canReopenSession(m, sessionId) {
    var after := reopenSession(m, sessionId);
    forall i | 0 <= i < |m.sessions|
      ensures after.sessions[i].status.SessionBlocked? ==> after.sessions[i].blockReason != ""
    {
      assert m.sessions[i] in m.sessions;
    }
    MapPreservesSessionInvariants(m, after);
  }
}
