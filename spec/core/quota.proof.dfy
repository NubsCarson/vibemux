lemma UniqueAccountIdsBridge(q: QuotaState)
  ensures alwaysUniqueAccountIds(q) <==>
    !(exists a :: a in q.accounts && !(|ProofLib.Filter((b: Account) => (b.accountId == a.accountId), q.accounts)| == 1))
{}

lemma UniqueAccountMatch(q: QuotaState, x: Account, y: Account)
  requires alwaysUniqueAccountIds(q)
  requires x in q.accounts && y in q.accounts && x.accountId == y.accountId
  ensures x == y
{
  UniqueAccountIdsBridge(q);
  var i :| 0 <= i < |q.accounts| && q.accounts[i] == x;
  var j :| 0 <= j < |q.accounts| && q.accounts[j] == y;
  if i != j {
    var p := (b: Account) => (b.accountId == x.accountId);
    ProofLib.FilterTwo(p, q.accounts, i, j);
    assert |ProofLib.Filter(p, q.accounts)| == 1;
  }
}

lemma MapPreservesAccountIds(q: QuotaState, after: QuotaState)
  requires alwaysUniqueAccountIds(q)
  requires |after.accounts| == |q.accounts|
  requires forall i :: 0 <= i < |q.accounts| ==> after.accounts[i].accountId == q.accounts[i].accountId
  ensures alwaysUniqueAccountIds(after)
{
  UniqueAccountIdsBridge(q);
  UniqueAccountIdsBridge(after);
  forall a | a in after.accounts
    ensures |ProofLib.Filter((b: Account) => (b.accountId == a.accountId), after.accounts)| == 1
  {
    var i :| 0 <= i < |after.accounts| && after.accounts[i] == a;
    assert q.accounts[i] in q.accounts;
    var p := (b: Account) => (b.accountId == a.accountId);
    var r := (b: Account) => (b.accountId == q.accounts[i].accountId);
    ProofLib.FilterLengthPointwise(r, p, q.accounts, after.accounts);
  }
}

lemma AccountProviderPointwise(xs: seq<Account>, ys: seq<Account>, id: string, init: Provider)
  requires |xs| == |ys|
  requires forall i :: 0 <= i < |xs| ==> xs[i].accountId == ys[i].accountId && xs[i].provider == ys[i].provider
  ensures Std.Collections.Seq.FoldLeft((found: Provider, a: Account) => (if (a.accountId == id) then a.provider else found), init, xs) ==
          Std.Collections.Seq.FoldLeft((found: Provider, a: Account) => (if (a.accountId == id) then a.provider else found), init, ys)
  decreases |xs|
{
  if |xs| > 0 {
    var f := (found: Provider, a: Account) => (if (a.accountId == id) then a.provider else found);
    assert xs[0].accountId == ys[0].accountId && xs[0].provider == ys[0].provider;
    var nextInit := f(init, xs[0]);
    assert forall i :: 0 <= i < |xs[1..]| ==> xs[1..][i] == xs[i + 1] && ys[1..][i] == ys[i + 1];
    AccountProviderPointwise(xs[1..], ys[1..], id, nextInit);
  }
}

lemma AccountProviderAppendOther(xs: seq<Account>, added: Account, id: string, init: Provider)
  requires added.accountId != id
  ensures Std.Collections.Seq.FoldLeft((found: Provider, a: Account) => (if (a.accountId == id) then a.provider else found), init, xs + [added]) ==
          Std.Collections.Seq.FoldLeft((found: Provider, a: Account) => (if (a.accountId == id) then a.provider else found), init, xs)
  decreases |xs|
{
  var f := (found: Provider, a: Account) => (if (a.accountId == id) then a.provider else found);
  if |xs| == 0 {
    assert xs + [added] == [added];
  } else {
    assert (xs + [added])[0] == xs[0];
    assert (xs + [added])[1..] == xs[1..] + [added];
    AccountProviderAppendOther(xs[1..], added, id, f(init, xs[0]));
  }
}

lemma AccountProviderMatch(accs: seq<Account>, id: string, p: Provider, init: Provider)
  requires exists a :: a in accs && a.accountId == id
  requires forall a :: a in accs && a.accountId == id ==> a.provider == p
  ensures Std.Collections.Seq.FoldLeft((found: Provider, a: Account) => (if (a.accountId == id) then a.provider else found), init, accs) == p
  decreases |accs|
{
  var f := (found: Provider, a: Account) => (if (a.accountId == id) then a.provider else found);
  var nextInit := f(init, accs[0]);
  if exists a :: a in accs[1..] && a.accountId == id {
    assert forall a :: a in accs[1..] ==> a in accs;
    AccountProviderMatch(accs[1..], id, p, nextInit);
  } else {
    var matched :| matched in accs && matched.accountId == id;
    assert matched == accs[0];
    assert accs[0].provider == p;
    AccountProviderUnchanged(accs[1..], id, p);
  }
}

lemma AccountProviderUnchanged(accs: seq<Account>, id: string, init: Provider)
  requires forall a :: a in accs ==> a.accountId != id
  ensures Std.Collections.Seq.FoldLeft((found: Provider, a: Account) => (if (a.accountId == id) then a.provider else found), init, accs) == init
  decreases |accs|
{
  if |accs| > 0 {
    assert accs[0] in accs;
    assert forall a :: a in accs[1..] ==> a in accs;
    AccountProviderUnchanged(accs[1..], id, init);
  }
}

lemma FirstReadyIdFold(accs: seq<Account>, init: string)
  ensures
    var res := Std.Collections.Seq.FoldLeft((chosen: string, a: Account) => (if (chosen != "") then chosen else (if a.status.Ready? then a.accountId else "")), init, accs);
    res == "" || res == init || isAccountReady(accs, res)
  decreases |accs|
{
  if |accs| > 0 {
    var f := (chosen: string, a: Account) => (if (chosen != "") then chosen else (if a.status.Ready? then a.accountId else ""));
    var nextInit := f(init, accs[0]);
    FirstReadyIdFold(accs[1..], nextInit);
    var res := Std.Collections.Seq.FoldLeft(f, nextInit, accs[1..]);
    if res != "" && res != init {
      if res == nextInit {
        assert accs[0] in accs && accs[0].accountId == res && accs[0].status.Ready?;
      } else {
        var a :| a in accs[1..] && a.accountId == res && a.status.Ready?;
        assert a in accs;
      }
    }
  }
}

lemma FirstReadyIdIsReady(accs: seq<Account>)
  ensures firstReadyId(accs) == "" || isAccountReady(accs, firstReadyId(accs))
{
  FirstReadyIdFold(accs, "");
}

lemma FirstReadyIdForProviderFold(accs: seq<Account>, provider: Provider, init: string)
  ensures
    var res := Std.Collections.Seq.FoldLeft((chosen: string, a: Account) => (if (chosen != "") then chosen else (if (a.status.Ready? && (a.provider == provider)) then a.accountId else "")), init, accs);
    res == "" || res == init || (exists a :: a in accs && a.accountId == res && a.status.Ready? && a.provider == provider)
  decreases |accs|
{
  if |accs| > 0 {
    var f := (chosen: string, a: Account) => (if (chosen != "") then chosen else (if (a.status.Ready? && (a.provider == provider)) then a.accountId else ""));
    var nextInit := f(init, accs[0]);
    FirstReadyIdForProviderFold(accs[1..], provider, nextInit);
    var res := Std.Collections.Seq.FoldLeft(f, nextInit, accs[1..]);
    if res != "" && res != init {
      if res == nextInit {
        assert accs[0] in accs && accs[0].accountId == res && accs[0].status.Ready? && accs[0].provider == provider;
      } else {
        var a :| a in accs[1..] && a.accountId == res && a.status.Ready? && a.provider == provider;
        assert a in accs;
      }
    }
  }
}

lemma SelectFailoverTargetProps(accs: seq<Account>, failedProvider: Provider, allowCrossProvider: bool)
  ensures
    var target := selectFailoverTarget(accs, failedProvider, allowCrossProvider);
    (target == "" || isAccountReady(accs, target)) &&
    (!allowCrossProvider && target != "" ==> exists a :: a in accs && a.accountId == target && a.status.Ready? && a.provider == failedProvider)
{
  FirstReadyIdForProviderFold(accs, failedProvider, "");
  FirstReadyIdIsReady(accs);
}

lemma FirstRecoveredIdFold(beforeAccs: seq<Account>, afterAccs: seq<Account>, init: string)
  ensures
    var res := Std.Collections.Seq.FoldLeft((chosen: string, a: Account) => (if (chosen != "") then chosen else (if (a.status.Ready? && !(isAccountReady(beforeAccs, a.accountId))) then a.accountId else "")), init, afterAccs);
    res == "" || res == init || isAccountReady(afterAccs, res)
  decreases |afterAccs|
{
  if |afterAccs| > 0 {
    var f := (chosen: string, a: Account) => (if (chosen != "") then chosen else (if (a.status.Ready? && !(isAccountReady(beforeAccs, a.accountId))) then a.accountId else ""));
    var nextInit := f(init, afterAccs[0]);
    FirstRecoveredIdFold(beforeAccs, afterAccs[1..], nextInit);
    var res := Std.Collections.Seq.FoldLeft(f, nextInit, afterAccs[1..]);
    if res != "" && res != init {
      if res == nextInit {
        assert afterAccs[0] in afterAccs && afterAccs[0].accountId == res && afterAccs[0].status.Ready?;
      } else {
        var a :| a in afterAccs[1..] && a.accountId == res && a.status.Ready?;
        assert a in afterAccs;
      }
    }
  }
}

lemma FirstRecoveredIdIsReady(beforeAccs: seq<Account>, afterAccs: seq<Account>)
  ensures firstRecoveredId(beforeAccs, afterAccs) == "" || isAccountReady(afterAccs, firstRecoveredId(beforeAccs, afterAccs))
{
  FirstRecoveredIdFold(beforeAccs, afterAccs, "");
}

lemma registerAccount_ensures(q: QuotaState, accountId: string, provider: Provider, fiveHourLimit: int, weeklyLimit: int)
  ensures (inv(q) ==> canRegisterAccount(q, accountId, provider, fiveHourLimit, weeklyLimit) ==> alwaysActiveAccountIsReady(registerAccount(q, accountId, provider, fiveHourLimit, weeklyLimit)))
  ensures (inv(q) ==> canRegisterAccount(q, accountId, provider, fiveHourLimit, weeklyLimit) ==> alwaysWellFormedQuotaState(registerAccount(q, accountId, provider, fiveHourLimit, weeklyLimit)))
  ensures (inv(q) ==> canRegisterAccount(q, accountId, provider, fiveHourLimit, weeklyLimit) ==> alwaysReadyAccountsWithinLimits(registerAccount(q, accountId, provider, fiveHourLimit, weeklyLimit)))
  ensures (inv(q) ==> canRegisterAccount(q, accountId, provider, fiveHourLimit, weeklyLimit) ==> alwaysUniqueAccountIds(registerAccount(q, accountId, provider, fiveHourLimit, weeklyLimit)))
  ensures (inv(q) ==> canRegisterAccount(q, accountId, provider, fiveHourLimit, weeklyLimit) ==> stepMonotonicClockAndFailovers(q, registerAccount(q, accountId, provider, fiveHourLimit, weeklyLimit)))
  ensures (inv(q) ==> canRegisterAccount(q, accountId, provider, fiveHourLimit, weeklyLimit) ==> stepCrossProviderRespected(q, registerAccount(q, accountId, provider, fiveHourLimit, weeklyLimit)))
{
  if inv(q) && canRegisterAccount(q, accountId, provider, fiveHourLimit, weeklyLimit) {
    var after := registerAccount(q, accountId, provider, fiveHourLimit, weeklyLimit);
    var added := Account(accountId, provider, 0, fiveHourLimit, 0, weeklyLimit, AccountStatus.Ready, 0);
    assert after.accounts == q.accounts + [added];
    UniqueAccountIdsBridge(q);
    UniqueAccountIdsBridge(after);
    forall a | a in after.accounts
      ensures |ProofLib.Filter((b: Account) => (b.accountId == a.accountId), after.accounts)| == 1
    {
      var p := (b: Account) => (b.accountId == a.accountId);
      ProofLib.FilterAppend(p, q.accounts, added);
      if a == added {
        ProofLib.FilterNone(p, q.accounts);
      } else {
        assert a in q.accounts;
        assert a.accountId != accountId;
      }
    }
    if q.activeAccountId != "" {
      var active :| active in q.accounts && active.accountId == q.activeAccountId && active.status.Ready?;
      assert added.accountId != q.activeAccountId;
      AccountProviderAppendOther(q.accounts, added, q.activeAccountId, Provider.Claude);
    }
  }
}

lemma recordUsage_ensures(q: QuotaState, accountId: string, tokens: int)
  ensures (inv(q) ==> canRecordUsage(q, accountId, tokens) ==> alwaysActiveAccountIsReady(recordUsage(q, accountId, tokens)))
  ensures (inv(q) ==> canRecordUsage(q, accountId, tokens) ==> alwaysWellFormedQuotaState(recordUsage(q, accountId, tokens)))
  ensures (inv(q) ==> canRecordUsage(q, accountId, tokens) ==> alwaysReadyAccountsWithinLimits(recordUsage(q, accountId, tokens)))
  ensures (inv(q) ==> canRecordUsage(q, accountId, tokens) ==> alwaysUniqueAccountIds(recordUsage(q, accountId, tokens)))
  ensures (inv(q) ==> canRecordUsage(q, accountId, tokens) ==> stepMonotonicClockAndFailovers(q, recordUsage(q, accountId, tokens)))
  ensures (inv(q) ==> canRecordUsage(q, accountId, tokens) ==> stepCrossProviderRespected(q, recordUsage(q, accountId, tokens)))
{
  if inv(q) && canRecordUsage(q, accountId, tokens) {
    var after := recordUsage(q, accountId, tokens);
    MapPreservesAccountIds(q, after);
    var failedProvider := accountProvider(q.accounts, if q.activeAccountId != "" then q.activeAccountId else accountId);
    SelectFailoverTargetProps(after.accounts, failedProvider, q.allowCrossProviderFailover);
    if !q.allowCrossProviderFailover && q.activeAccountId != "" && after.activeAccountId != "" {
      if after.activeAccountId == q.activeAccountId {
        AccountProviderPointwise(q.accounts, after.accounts, q.activeAccountId, Provider.Claude);
      } else {
        var chosen :| chosen in after.accounts && chosen.accountId == after.activeAccountId && chosen.status.Ready? && chosen.provider == failedProvider;
        forall a | a in after.accounts && a.accountId == after.activeAccountId
          ensures a.provider == failedProvider
        {
          UniqueAccountMatch(after, a, chosen);
        }
        AccountProviderMatch(after.accounts, after.activeAccountId, failedProvider, Provider.Claude);
      }
    }
  }
}

lemma markRateLimited_ensures(q: QuotaState, accountId: string, cooldownSeconds: int)
  ensures (inv(q) ==> canMarkRateLimited(q, accountId, cooldownSeconds) ==> alwaysActiveAccountIsReady(markRateLimited(q, accountId, cooldownSeconds)))
  ensures (inv(q) ==> canMarkRateLimited(q, accountId, cooldownSeconds) ==> alwaysWellFormedQuotaState(markRateLimited(q, accountId, cooldownSeconds)))
  ensures (inv(q) ==> canMarkRateLimited(q, accountId, cooldownSeconds) ==> alwaysReadyAccountsWithinLimits(markRateLimited(q, accountId, cooldownSeconds)))
  ensures (inv(q) ==> canMarkRateLimited(q, accountId, cooldownSeconds) ==> alwaysUniqueAccountIds(markRateLimited(q, accountId, cooldownSeconds)))
  ensures (inv(q) ==> canMarkRateLimited(q, accountId, cooldownSeconds) ==> stepMonotonicClockAndFailovers(q, markRateLimited(q, accountId, cooldownSeconds)))
  ensures (inv(q) ==> canMarkRateLimited(q, accountId, cooldownSeconds) ==> stepCrossProviderRespected(q, markRateLimited(q, accountId, cooldownSeconds)))
{
  if inv(q) && canMarkRateLimited(q, accountId, cooldownSeconds) {
    var after := markRateLimited(q, accountId, cooldownSeconds);
    MapPreservesAccountIds(q, after);
    var failedProvider := accountProvider(q.accounts, if q.activeAccountId != "" then q.activeAccountId else accountId);
    SelectFailoverTargetProps(after.accounts, failedProvider, q.allowCrossProviderFailover);
    if !q.allowCrossProviderFailover && q.activeAccountId != "" && after.activeAccountId != "" {
      if after.activeAccountId == q.activeAccountId {
        AccountProviderPointwise(q.accounts, after.accounts, q.activeAccountId, Provider.Claude);
      } else {
        var chosen :| chosen in after.accounts && chosen.accountId == after.activeAccountId && chosen.status.Ready? && chosen.provider == failedProvider;
        forall a | a in after.accounts && a.accountId == after.activeAccountId
          ensures a.provider == failedProvider
        {
          UniqueAccountMatch(after, a, chosen);
        }
        AccountProviderMatch(after.accounts, after.activeAccountId, failedProvider, Provider.Claude);
      }
    }
  }
}

lemma advanceClock_ensures(q: QuotaState, delta: int)
  ensures (inv(q) ==> canAdvanceClock(q, delta) ==> alwaysActiveAccountIsReady(advanceClock(q, delta)))
  ensures (inv(q) ==> canAdvanceClock(q, delta) ==> alwaysWellFormedQuotaState(advanceClock(q, delta)))
  ensures (inv(q) ==> canAdvanceClock(q, delta) ==> alwaysReadyAccountsWithinLimits(advanceClock(q, delta)))
  ensures (inv(q) ==> canAdvanceClock(q, delta) ==> alwaysUniqueAccountIds(advanceClock(q, delta)))
  ensures (inv(q) ==> canAdvanceClock(q, delta) ==> stepMonotonicClockAndFailovers(q, advanceClock(q, delta)))
  ensures (inv(q) ==> canAdvanceClock(q, delta) ==> stepCrossProviderRespected(q, advanceClock(q, delta)))
{
  if inv(q) && canAdvanceClock(q, delta) {
    var after := advanceClock(q, delta);
    MapPreservesAccountIds(q, after);
    if q.activeAccountId == "" {
      FirstRecoveredIdIsReady(q.accounts, after.accounts);
      FirstReadyIdIsReady(after.accounts);
    } else {
      var a :| a in q.accounts && a.accountId == q.activeAccountId && a.status.Ready?;
      var i :| 0 <= i < |q.accounts| && q.accounts[i] == a;
      assert after.accounts[i] == a;
      assert after.accounts[i] in after.accounts;
      AccountProviderPointwise(q.accounts, after.accounts, q.activeAccountId, Provider.Claude);
    }
  }
}

lemma resetWeeklyUsage_ensures(q: QuotaState, accountId: string)
  ensures (inv(q) ==> canResetWeeklyUsage(q, accountId) ==> alwaysActiveAccountIsReady(resetWeeklyUsage(q, accountId)))
  ensures (inv(q) ==> canResetWeeklyUsage(q, accountId) ==> alwaysWellFormedQuotaState(resetWeeklyUsage(q, accountId)))
  ensures (inv(q) ==> canResetWeeklyUsage(q, accountId) ==> alwaysReadyAccountsWithinLimits(resetWeeklyUsage(q, accountId)))
  ensures (inv(q) ==> canResetWeeklyUsage(q, accountId) ==> alwaysUniqueAccountIds(resetWeeklyUsage(q, accountId)))
  ensures (inv(q) ==> canResetWeeklyUsage(q, accountId) ==> stepMonotonicClockAndFailovers(q, resetWeeklyUsage(q, accountId)))
  ensures (inv(q) ==> canResetWeeklyUsage(q, accountId) ==> stepCrossProviderRespected(q, resetWeeklyUsage(q, accountId)))
{
  if inv(q) && canResetWeeklyUsage(q, accountId) {
    var after := resetWeeklyUsage(q, accountId);
    MapPreservesAccountIds(q, after);
    if q.activeAccountId == "" {
      var target :| target in q.accounts && target.accountId == accountId && target.status.Cooldown? && target.weeklyUsed >= target.weeklyLimit && target.cooldownUntil <= q.clock;
      var i :| 0 <= i < |q.accounts| && q.accounts[i] == target;
      assert after.accounts[i] in after.accounts && after.accounts[i].accountId == accountId && after.accounts[i].status.Ready?;
    } else {
      var active :| active in q.accounts && active.accountId == q.activeAccountId && active.status.Ready?;
      var i :| 0 <= i < |q.accounts| && q.accounts[i] == active;
      assert after.accounts[i] in after.accounts && after.accounts[i].accountId == q.activeAccountId && after.accounts[i].status.Ready?;
      AccountProviderPointwise(q.accounts, after.accounts, q.activeAccountId, Provider.Claude);
    }
  }
}

lemma setCrossProviderFailover_ensures(q: QuotaState, allow: bool)
  ensures (inv(q) ==> canSetCrossProviderFailover(q, allow) ==> alwaysActiveAccountIsReady(setCrossProviderFailover(q, allow)))
  ensures (inv(q) ==> canSetCrossProviderFailover(q, allow) ==> alwaysWellFormedQuotaState(setCrossProviderFailover(q, allow)))
  ensures (inv(q) ==> canSetCrossProviderFailover(q, allow) ==> alwaysReadyAccountsWithinLimits(setCrossProviderFailover(q, allow)))
  ensures (inv(q) ==> canSetCrossProviderFailover(q, allow) ==> alwaysUniqueAccountIds(setCrossProviderFailover(q, allow)))
  ensures (inv(q) ==> canSetCrossProviderFailover(q, allow) ==> stepMonotonicClockAndFailovers(q, setCrossProviderFailover(q, allow)))
  ensures (inv(q) ==> canSetCrossProviderFailover(q, allow) ==> stepCrossProviderRespected(q, setCrossProviderFailover(q, allow)))
{
  if inv(q) && canSetCrossProviderFailover(q, allow) {
    FirstReadyIdIsReady(q.accounts);
  }
}

lemma disableAccount_ensures(q: QuotaState, accountId: string)
  ensures (inv(q) ==> canDisableAccount(q, accountId) ==> alwaysActiveAccountIsReady(disableAccount(q, accountId)))
  ensures (inv(q) ==> canDisableAccount(q, accountId) ==> alwaysWellFormedQuotaState(disableAccount(q, accountId)))
  ensures (inv(q) ==> canDisableAccount(q, accountId) ==> alwaysReadyAccountsWithinLimits(disableAccount(q, accountId)))
  ensures (inv(q) ==> canDisableAccount(q, accountId) ==> alwaysUniqueAccountIds(disableAccount(q, accountId)))
  ensures (inv(q) ==> canDisableAccount(q, accountId) ==> stepMonotonicClockAndFailovers(q, disableAccount(q, accountId)))
  ensures (inv(q) ==> canDisableAccount(q, accountId) ==> stepCrossProviderRespected(q, disableAccount(q, accountId)))
{
  if inv(q) && canDisableAccount(q, accountId) {
    var after := disableAccount(q, accountId);
    MapPreservesAccountIds(q, after);
    var failedProvider := accountProvider(q.accounts, if q.activeAccountId != "" then q.activeAccountId else accountId);
    SelectFailoverTargetProps(after.accounts, failedProvider, q.allowCrossProviderFailover);
    if !q.allowCrossProviderFailover && q.activeAccountId != "" && after.activeAccountId != "" {
      if after.activeAccountId == q.activeAccountId {
        AccountProviderPointwise(q.accounts, after.accounts, q.activeAccountId, Provider.Claude);
      } else {
        var chosen :| chosen in after.accounts && chosen.accountId == after.activeAccountId && chosen.status.Ready? && chosen.provider == failedProvider;
        forall a | a in after.accounts && a.accountId == after.activeAccountId
          ensures a.provider == failedProvider
        {
          UniqueAccountMatch(after, a, chosen);
        }
        AccountProviderMatch(after.accounts, after.activeAccountId, failedProvider, Provider.Claude);
      }
    }
  }
}
