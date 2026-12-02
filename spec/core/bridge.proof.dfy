lemma UniqueTaskIdsBridge(b: BridgeState)
  ensures alwaysUniqueTaskIds(b) <==>
    !(exists a :: a in b.tasks && !(|ProofLib.Filter((t: BridgeTask) => (t.taskId == a.taskId), b.tasks)| == 1))
{}

lemma UniqueTaskMatch(b: BridgeState, x: BridgeTask, y: BridgeTask)
  requires alwaysUniqueTaskIds(b)
  requires x in b.tasks && y in b.tasks && x.taskId == y.taskId
  ensures x == y
{
  UniqueTaskIdsBridge(b);
  var i :| 0 <= i < |b.tasks| && b.tasks[i] == x;
  var j :| 0 <= j < |b.tasks| && b.tasks[j] == y;
  if i != j {
    var p := (t: BridgeTask) => (t.taskId == x.taskId);
    ProofLib.FilterTwo(p, b.tasks, i, j);
    assert |ProofLib.Filter(p, b.tasks)| == 1;
  }
}

lemma MapPreservesTaskIds(b: BridgeState, after: BridgeState)
  requires alwaysUniqueTaskIds(b)
  requires |after.tasks| == |b.tasks|
  requires forall i :: 0 <= i < |b.tasks| ==> after.tasks[i].taskId == b.tasks[i].taskId
  ensures alwaysUniqueTaskIds(after)
{
  UniqueTaskIdsBridge(b);
  UniqueTaskIdsBridge(after);
  forall a | a in after.tasks
    ensures |ProofLib.Filter((t: BridgeTask) => (t.taskId == a.taskId), after.tasks)| == 1
  {
    var i :| 0 <= i < |after.tasks| && after.tasks[i] == a;
    assert b.tasks[i] in b.tasks;
    var p := (t: BridgeTask) => (t.taskId == a.taskId);
    var q := (t: BridgeTask) => (t.taskId == b.tasks[i].taskId);
    ProofLib.FilterLengthPointwise(q, p, b.tasks, after.tasks);
  }
}

lemma setNodeOnline_ensures(b: BridgeState, nodeId: string, online: bool)
  ensures (inv(b) ==> canSetNodeOnline(b, nodeId, online) ==> alwaysApprovalAndAuditInvariant(setNodeOnline(b, nodeId, online)))
  ensures (inv(b) ==> canSetNodeOnline(b, nodeId, online) ==> alwaysHumanOnlyDecisions(setNodeOnline(b, nodeId, online)))
  ensures (inv(b) ==> canSetNodeOnline(b, nodeId, online) ==> alwaysUniqueTaskIds(setNodeOnline(b, nodeId, online)))
  ensures (inv(b) ==> canSetNodeOnline(b, nodeId, online) ==> alwaysPostureValid(setNodeOnline(b, nodeId, online)))
  ensures (inv(b) ==> canSetNodeOnline(b, nodeId, online) ==> alwaysParanoidTasksNeedApproval(setNodeOnline(b, nodeId, online)))
  ensures (inv(b) ==> canSetNodeOnline(b, nodeId, online) ==> stepAuditAndTasksMonotonic(b, setNodeOnline(b, nodeId, online)))
  ensures (inv(b) ==> canSetNodeOnline(b, nodeId, online) ==> stepAgentNeverChangesPosture(b, "setNodeOnline", setNodeOnline(b, nodeId, online)))
{
  if inv(b) && canSetNodeOnline(b, nodeId, online) {
    var after := setNodeOnline(b, nodeId, online);
    forall t | t in after.tasks
      ensures nodeExists(after.nodes, t.targetNodeId)
    {
      assert t in b.tasks;
      var n :| n in b.nodes && n.nodeId == t.targetNodeId;
      var i :| 0 <= i < |b.nodes| && b.nodes[i] == n;
      assert after.nodes[i] in after.nodes && after.nodes[i].nodeId == t.targetNodeId;
    }
  }
}

lemma requestTask_ensures(b: BridgeState, taskId: string, idempotencyKey: string, fromAgent: string, toAgent: string, targetNodeId: string, requiresApproval: bool)
  ensures (inv(b) ==> canRequestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval) ==> alwaysApprovalAndAuditInvariant(requestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval)))
  ensures (inv(b) ==> canRequestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval) ==> alwaysHumanOnlyDecisions(requestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval)))
  ensures (inv(b) ==> canRequestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval) ==> alwaysUniqueTaskIds(requestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval)))
  ensures (inv(b) ==> canRequestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval) ==> alwaysPostureValid(requestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval)))
  ensures (inv(b) ==> canRequestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval) ==> alwaysParanoidTasksNeedApproval(requestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval)))
  ensures (inv(b) ==> canRequestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval) ==> stepAuditAndTasksMonotonic(b, requestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval)))
  ensures (inv(b) ==> canRequestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval) ==> stepAgentNeverChangesPosture(b, "requestTask", requestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval)))
{
  if inv(b) && canRequestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval) {
    var after := requestTask(b, taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval);
    var local_2 := (b.posture.PostureParanoid? || (if b.posture.PostureAutonomous? then false else requiresApproval));
    var local_3 := (if b.posture.PostureParanoid? then false else (b.posture.PostureAutonomous? || !(requiresApproval)));
    var local_4 := (if b.posture.PostureAutonomous? then BridgeActor.ActorHuman else BridgeActor.ActorAgent);
    var added := BridgeTask(taskId, idempotencyKey, fromAgent, toAgent, targetNodeId, requiresApproval, local_3, local_4, (if local_2 then BridgeTaskStatus.TaskPendingApproval else BridgeTaskStatus.TaskQueued), b.posture, "");
    assert after.tasks == b.tasks + [added];
    UniqueTaskIdsBridge(b);
    UniqueTaskIdsBridge(after);
    forall a | a in after.tasks
      ensures |ProofLib.Filter((t: BridgeTask) => (t.taskId == a.taskId), after.tasks)| == 1
    {
      var p := (t: BridgeTask) => (t.taskId == a.taskId);
      ProofLib.FilterAppend(p, b.tasks, added);
      if a == added {
        ProofLib.FilterNone(p, b.tasks);
      } else {
        assert a in b.tasks;
        assert a.taskId != taskId;
      }
    }
  }
}

lemma approveTask_ensures(b: BridgeState, taskId: string, by_: BridgeActor)
  ensures (inv(b) ==> canApproveTask(b, taskId, by_) ==> alwaysApprovalAndAuditInvariant(approveTask(b, taskId, by_)))
  ensures (inv(b) ==> canApproveTask(b, taskId, by_) ==> alwaysHumanOnlyDecisions(approveTask(b, taskId, by_)))
  ensures (inv(b) ==> canApproveTask(b, taskId, by_) ==> alwaysUniqueTaskIds(approveTask(b, taskId, by_)))
  ensures (inv(b) ==> canApproveTask(b, taskId, by_) ==> alwaysPostureValid(approveTask(b, taskId, by_)))
  ensures (inv(b) ==> canApproveTask(b, taskId, by_) ==> alwaysParanoidTasksNeedApproval(approveTask(b, taskId, by_)))
  ensures (inv(b) ==> canApproveTask(b, taskId, by_) ==> stepAuditAndTasksMonotonic(b, approveTask(b, taskId, by_)))
  ensures (inv(b) ==> canApproveTask(b, taskId, by_) ==> stepAgentNeverChangesPosture(b, "approveTask", approveTask(b, taskId, by_)))
{
  if inv(b) && canApproveTask(b, taskId, by_) {
    var after := approveTask(b, taskId, by_);
    MapPreservesTaskIds(b, after);
  }
}

lemma rejectTask_ensures(b: BridgeState, taskId: string, by_: BridgeActor)
  ensures (inv(b) ==> canRejectTask(b, taskId, by_) ==> alwaysApprovalAndAuditInvariant(rejectTask(b, taskId, by_)))
  ensures (inv(b) ==> canRejectTask(b, taskId, by_) ==> alwaysHumanOnlyDecisions(rejectTask(b, taskId, by_)))
  ensures (inv(b) ==> canRejectTask(b, taskId, by_) ==> alwaysUniqueTaskIds(rejectTask(b, taskId, by_)))
  ensures (inv(b) ==> canRejectTask(b, taskId, by_) ==> alwaysPostureValid(rejectTask(b, taskId, by_)))
  ensures (inv(b) ==> canRejectTask(b, taskId, by_) ==> alwaysParanoidTasksNeedApproval(rejectTask(b, taskId, by_)))
  ensures (inv(b) ==> canRejectTask(b, taskId, by_) ==> stepAuditAndTasksMonotonic(b, rejectTask(b, taskId, by_)))
  ensures (inv(b) ==> canRejectTask(b, taskId, by_) ==> stepAgentNeverChangesPosture(b, "rejectTask", rejectTask(b, taskId, by_)))
{
  if inv(b) && canRejectTask(b, taskId, by_) {
    var after := rejectTask(b, taskId, by_);
    MapPreservesTaskIds(b, after);
  }
}

lemma startTask_ensures(b: BridgeState, taskId: string)
  ensures (inv(b) ==> canStartTask(b, taskId) ==> alwaysApprovalAndAuditInvariant(startTask(b, taskId)))
  ensures (inv(b) ==> canStartTask(b, taskId) ==> alwaysHumanOnlyDecisions(startTask(b, taskId)))
  ensures (inv(b) ==> canStartTask(b, taskId) ==> alwaysUniqueTaskIds(startTask(b, taskId)))
  ensures (inv(b) ==> canStartTask(b, taskId) ==> alwaysPostureValid(startTask(b, taskId)))
  ensures (inv(b) ==> canStartTask(b, taskId) ==> alwaysParanoidTasksNeedApproval(startTask(b, taskId)))
  ensures (inv(b) ==> canStartTask(b, taskId) ==> stepAuditAndTasksMonotonic(b, startTask(b, taskId)))
  ensures (inv(b) ==> canStartTask(b, taskId) ==> stepAgentNeverChangesPosture(b, "startTask", startTask(b, taskId)))
{
  if inv(b) && canStartTask(b, taskId) {
    var after := startTask(b, taskId);
    MapPreservesTaskIds(b, after);
    var matched :| matched in b.tasks && matched.taskId == taskId && matched.status.TaskQueued?;
    forall t | t in after.tasks
      ensures nodeExists(after.nodes, t.targetNodeId) && (!(((t.status.TaskQueued? || t.status.TaskRunning?) || t.status.TaskCompleted?)) || (!(t.requiresApproval) || t.approved))
      ensures !(t.requestedPosture.PostureParanoid?) || ((!(((t.status.TaskQueued? || t.status.TaskRunning?) || t.status.TaskCompleted?)) || (t.approved && t.decidedBy.ActorHuman?)) && (!(t.approved) || t.decidedBy.ActorHuman?))
    {
      var i :| 0 <= i < |after.tasks| && after.tasks[i] == t;
      assert b.tasks[i] in b.tasks;
      if b.tasks[i].taskId == taskId {
        UniqueTaskMatch(b, b.tasks[i], matched);
      }
    }
  }
}

lemma completeTask_ensures(b: BridgeState, taskId: string, summary: string)
  ensures (inv(b) ==> canCompleteTask(b, taskId, summary) ==> alwaysApprovalAndAuditInvariant(completeTask(b, taskId, summary)))
  ensures (inv(b) ==> canCompleteTask(b, taskId, summary) ==> alwaysHumanOnlyDecisions(completeTask(b, taskId, summary)))
  ensures (inv(b) ==> canCompleteTask(b, taskId, summary) ==> alwaysUniqueTaskIds(completeTask(b, taskId, summary)))
  ensures (inv(b) ==> canCompleteTask(b, taskId, summary) ==> alwaysPostureValid(completeTask(b, taskId, summary)))
  ensures (inv(b) ==> canCompleteTask(b, taskId, summary) ==> alwaysParanoidTasksNeedApproval(completeTask(b, taskId, summary)))
  ensures (inv(b) ==> canCompleteTask(b, taskId, summary) ==> stepAuditAndTasksMonotonic(b, completeTask(b, taskId, summary)))
  ensures (inv(b) ==> canCompleteTask(b, taskId, summary) ==> stepAgentNeverChangesPosture(b, "completeTask", completeTask(b, taskId, summary)))
{
  if inv(b) && canCompleteTask(b, taskId, summary) {
    var after := completeTask(b, taskId, summary);
    MapPreservesTaskIds(b, after);
    var matched :| matched in b.tasks && matched.taskId == taskId && matched.status.TaskRunning?;
    forall t | t in after.tasks
      ensures nodeExists(after.nodes, t.targetNodeId) && (!(((t.status.TaskQueued? || t.status.TaskRunning?) || t.status.TaskCompleted?)) || (!(t.requiresApproval) || t.approved))
      ensures !(t.requestedPosture.PostureParanoid?) || ((!(((t.status.TaskQueued? || t.status.TaskRunning?) || t.status.TaskCompleted?)) || (t.approved && t.decidedBy.ActorHuman?)) && (!(t.approved) || t.decidedBy.ActorHuman?))
    {
      var i :| 0 <= i < |after.tasks| && after.tasks[i] == t;
      assert b.tasks[i] in b.tasks;
      if b.tasks[i].taskId == taskId {
        UniqueTaskMatch(b, b.tasks[i], matched);
      }
    }
  }
}

lemma failTask_ensures(b: BridgeState, taskId: string, summary: string)
  ensures (inv(b) ==> canFailTask(b, taskId, summary) ==> alwaysApprovalAndAuditInvariant(failTask(b, taskId, summary)))
  ensures (inv(b) ==> canFailTask(b, taskId, summary) ==> alwaysHumanOnlyDecisions(failTask(b, taskId, summary)))
  ensures (inv(b) ==> canFailTask(b, taskId, summary) ==> alwaysUniqueTaskIds(failTask(b, taskId, summary)))
  ensures (inv(b) ==> canFailTask(b, taskId, summary) ==> alwaysPostureValid(failTask(b, taskId, summary)))
  ensures (inv(b) ==> canFailTask(b, taskId, summary) ==> alwaysParanoidTasksNeedApproval(failTask(b, taskId, summary)))
  ensures (inv(b) ==> canFailTask(b, taskId, summary) ==> stepAuditAndTasksMonotonic(b, failTask(b, taskId, summary)))
  ensures (inv(b) ==> canFailTask(b, taskId, summary) ==> stepAgentNeverChangesPosture(b, "failTask", failTask(b, taskId, summary)))
{
  if inv(b) && canFailTask(b, taskId, summary) {
    var after := failTask(b, taskId, summary);
    MapPreservesTaskIds(b, after);
  }
}
