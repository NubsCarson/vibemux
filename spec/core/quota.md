# Quota Router

## Story: Track multi-account 5-hour and weekly limits with deterministic failover

> As a developer running parallel Claude, Codex, and Antigravity agents across multiple subscriptions, I want vibemux to track rolling 5-hour and weekly usage, put rate-limited accounts into cooldown, and seamlessly fail over to the next healthy account so long runs never stall.

### Quota state tracks registered profiles, usage windows, cooldowns, and the active account

Accounts belong to a provider (`Claude`, `Codex`, or `Antigravity`), start `Ready` with zero usage and strictly positive 5-hour and weekly limits, and can transition between `Ready`, `Cooldown`, and `Disabled`. Quota state also tracks `allowCrossProviderFailover` (default `false`), controlling whether automatic or manual failover may switch across providers.

```quint
type Provider = Claude | Codex | Antigravity
type AccountStatus = Ready | Cooldown | Disabled
type Account = {
  accountId: str,
  provider: Provider,
  fiveHourUsed: int,
  fiveHourLimit: int,
  weeklyUsed: int,
  weeklyLimit: int,
  status: AccountStatus,
  cooldownUntil: int
}
type QuotaState = {
  clock: int,
  accounts: List[Account],
  activeAccountId: str,
  blockedReason: str,
  failoverCount: int,
  allowCrossProviderFailover: bool
}

pure val initial: QuotaState = {
  clock: 0,
  accounts: List(),
  activeAccountId: "",
  blockedReason: "",
  failoverCount: 0,
  allowCrossProviderFailover: false
}

pure val accountIdValues = Set("", "claude-a", "claude-b", "codex-a")
pure val fiveHourLimitValues = Set(0, 100)
pure val weeklyLimitValues = Set(0, 200)
pure val tokensValues = Set(0, 50, 100, 200)
pure val cooldownSecondsValues = Set(0, 60, 1800)
pure val deltaValues = Set(0, 60, 1800, 86400)
pure val targetAccountIdValues = Set("", "claude-a", "claude-b", "codex-a")

pure def accountExists(accs: List[Account], id: str): bool =
  accs.some(a => a.accountId == id)

pure def isAccountReady(accs: List[Account], id: str): bool =
  accs.some(a => a.accountId == id and a.status == Ready)

pure def isAccountDisableable(accs: List[Account], id: str): bool =
  accs.some(a => a.accountId == id and (a.status == Ready or a.status == Cooldown))

pure def accountProvider(accs: List[Account], id: str): Provider =
  accs.foldl(Claude, (found, a) => if (a.accountId == id) a.provider else found)

pure def firstReadyId(accs: List[Account]): str =
  accs.foldl("", (chosen, a) => if (chosen != "") chosen else if (a.status == Ready) a.accountId else "")

pure def firstReadyIdForProvider(accs: List[Account], provider: Provider): str =
  accs.foldl("", (chosen, a) => if (chosen != "") chosen else if (a.status == Ready and a.provider == provider) a.accountId else "")

pure def selectFailoverTarget(accs: List[Account], failedProvider: Provider, allowCrossProvider: bool): str = {
  val sameProvider = firstReadyIdForProvider(accs, failedProvider)
  if (sameProvider != "") sameProvider
  else if (allowCrossProvider) firstReadyId(accs)
  else ""
}

pure def firstRecoveredId(beforeAccs: List[Account], afterAccs: List[Account]): str =
  afterAccs.foldl("", (chosen, a) =>
    if (chosen != "") chosen
    else if (a.status == Ready and not(isAccountReady(beforeAccs, a.accountId))) a.accountId
    else ""
  )

pure def applyAccountUsage(a: Account, tokens: int, clock: int): Account = {
  val nextFive = a.fiveHourUsed + tokens
  val nextWeek = a.weeklyUsed + tokens
  val weeklyExhausted = nextWeek >= a.weeklyLimit
  val fiveHourExhausted = nextFive >= a.fiveHourLimit
  val exhausted = weeklyExhausted or fiveHourExhausted
  val nextCooldown =
    if (weeklyExhausted) clock + 86400
    else if (fiveHourExhausted) clock + 1800
    else a.cooldownUntil
  {
    ...a,
    fiveHourUsed: nextFive,
    weeklyUsed: nextWeek,
    status: if (exhausted) Cooldown else Ready,
    cooldownUntil: nextCooldown
  }
}
```

### Registering an account requires a unique non-empty ID and positive limits

The first registered ready account becomes active automatically.

```quint
pure def canRegisterAccount(
  q: QuotaState,
  accountId: str,
  provider: Provider,
  fiveHourLimit: int,
  weeklyLimit: int
): bool =
  accountId != "" and not(accountExists(q.accounts, accountId)) and fiveHourLimit > 0 and weeklyLimit > 0

pure def registerAccount(
  q: QuotaState,
  accountId: str,
  provider: Provider,
  fiveHourLimit: int,
  weeklyLimit: int
): QuotaState = {
  val added: Account = {
    accountId: accountId,
    provider: provider,
    fiveHourUsed: 0,
    fiveHourLimit: fiveHourLimit,
    weeklyUsed: 0,
    weeklyLimit: weeklyLimit,
    status: Ready,
    cooldownUntil: 0
  }
  val nextAccounts = q.accounts.append(added)
  val nextActive = if (q.activeAccountId == "") accountId else q.activeAccountId
  {
    ...q,
    accounts: nextAccounts,
    activeAccountId: nextActive,
    blockedReason: if (nextActive != "") "" else q.blockedReason
  }
}
```

### Recording positive usage updates rolling windows and parks exhausted accounts in cooldown

When an account reaches its weekly limit, it enters `Cooldown` for 86,400 seconds; when it reaches its 5-hour limit with weekly capacity remaining, it enters `Cooldown` for 1,800 seconds. If the active account loses readiness, the router selects another ready account of the same provider first, falling back cross-provider only when `allowCrossProviderFailover` is enabled, or marks the router blocked on `QuotaExhausted`.

```quint
pure def canRecordUsage(q: QuotaState, accountId: str, tokens: int): bool =
  tokens > 0 and isAccountReady(q.accounts, accountId)

pure def recordUsage(q: QuotaState, accountId: str, tokens: int): QuotaState = {
  val nextAccounts = q.accounts.listMap(a =>
    if (a.accountId == accountId) applyAccountUsage(a, tokens, q.clock)
    else a
  )
  val activeStillReady = q.activeAccountId != "" and isAccountReady(nextAccounts, q.activeAccountId)
  val failedProvider = accountProvider(q.accounts, if (q.activeAccountId != "") q.activeAccountId else accountId)
  val nextActive =
    if (activeStillReady) q.activeAccountId
    else selectFailoverTarget(nextAccounts, failedProvider, q.allowCrossProviderFailover)
  {
    ...q,
    accounts: nextAccounts,
    activeAccountId: nextActive,
    blockedReason: if (nextActive == "") "QuotaExhausted" else "",
    failoverCount: if (not(activeStillReady) and nextActive != "" and q.activeAccountId != "") q.failoverCount + 1 else q.failoverCount
  }
}
```

### Rate-limited accounts enter cooldown and trigger failover or block cleanly

A ready account that hits a provider rate limit enters `Cooldown` until `clock + cooldownSeconds`. Failover prefers a ready account of the same provider and falls back cross-provider only when `allowCrossProviderFailover` is `true`.

```quint
pure def canMarkRateLimited(q: QuotaState, accountId: str, cooldownSeconds: int): bool =
  cooldownSeconds > 0 and isAccountReady(q.accounts, accountId)

pure def markRateLimited(q: QuotaState, accountId: str, cooldownSeconds: int): QuotaState = {
  val nextAccounts = q.accounts.listMap(a =>
    if (a.accountId == accountId) { ...a, status: Cooldown, cooldownUntil: q.clock + cooldownSeconds }
    else a
  )
  val activeStillReady = q.activeAccountId != "" and isAccountReady(nextAccounts, q.activeAccountId)
  val failedProvider = accountProvider(q.accounts, if (q.activeAccountId != "") q.activeAccountId else accountId)
  val nextActive =
    if (activeStillReady) q.activeAccountId
    else selectFailoverTarget(nextAccounts, failedProvider, q.allowCrossProviderFailover)
  {
    ...q,
    accounts: nextAccounts,
    activeAccountId: nextActive,
    blockedReason: if (nextActive == "") "QuotaExhausted" else "",
    failoverCount: if (not(activeStillReady) and nextActive != "" and q.activeAccountId != "") q.failoverCount + 1 else q.failoverCount
  }
}
```

### Advancing the clock expires finished cooldowns and restores ready accounts

Advancing the clock restores cooled-down accounts whose `cooldownUntil <= nextClock` only when `weeklyUsed < weeklyLimit`, resetting `fiveHourUsed` to 0 and setting `status` to `Ready`. Weekly-exhausted accounts stay in `Cooldown` so they never burst again before an explicit weekly reset.

```quint
pure def canAdvanceClock(q: QuotaState, delta: int): bool = delta > 0

pure def advanceClock(q: QuotaState, delta: int): QuotaState = {
  val nextClock = q.clock + delta
  val nextAccounts = q.accounts.listMap(a =>
    if (a.status == Cooldown and a.cooldownUntil <= nextClock and a.weeklyUsed < a.weeklyLimit)
      { ...a, status: Ready, fiveHourUsed: 0, cooldownUntil: 0 }
    else a
  )
  val recoveredId = firstRecoveredId(q.accounts, nextAccounts)
  val nextActive =
    if (q.activeAccountId != "") q.activeAccountId
    else if (recoveredId != "") recoveredId
    else if (q.allowCrossProviderFailover) firstReadyId(nextAccounts)
    else ""
  {
    ...q,
    clock: nextClock,
    accounts: nextAccounts,
    activeAccountId: nextActive,
    blockedReason: if (nextActive != "") "" else q.blockedReason
  }
}
```

### Explicit weekly reset restores a weekly-exhausted account after cooldown expiry

Once a weekly-exhausted account's cooldown expires (`cooldownUntil <= clock`), an explicit weekly reset zeroes both `fiveHourUsed` and `weeklyUsed` and returns the account to `Ready`.

```quint
pure def canResetWeeklyUsage(q: QuotaState, accountId: str): bool =
  q.accounts.some(a =>
    a.accountId == accountId
      and a.status == Cooldown
      and a.weeklyUsed >= a.weeklyLimit
      and a.cooldownUntil <= q.clock
  )

pure def resetWeeklyUsage(q: QuotaState, accountId: str): QuotaState = {
  val nextAccounts = q.accounts.listMap(a =>
    if (a.accountId == accountId)
      { ...a, status: Ready, fiveHourUsed: 0, weeklyUsed: 0, cooldownUntil: 0 }
    else a
  )
  val nextActive = if (q.activeAccountId != "") q.activeAccountId else accountId
  {
    ...q,
    accounts: nextAccounts,
    activeAccountId: nextActive,
    blockedReason: if (nextActive != "") "" else q.blockedReason
  }
}
```

### Cross-provider failover policy controls whether failover may cross providers

Changing `allowCrossProviderFailover` updates the router policy and, when enabling cross-provider failover while blocked, selects a ready account if one exists.

```quint
pure def canSetCrossProviderFailover(q: QuotaState, allow: bool): bool =
  q.allowCrossProviderFailover != allow

pure def setCrossProviderFailover(q: QuotaState, allow: bool): QuotaState = {
  val nextActive =
    if (q.activeAccountId != "") q.activeAccountId
    else if (allow) firstReadyId(q.accounts)
    else ""
  {
    ...q,
    allowCrossProviderFailover: allow,
    activeAccountId: nextActive,
    blockedReason: if (nextActive != "") "" else q.blockedReason
  }
}
```

### Manual or automatic failover switches only to a distinct ready account

When an active account is set and `allowCrossProviderFailover` is `false`, manual failover only allows switching to a ready account of the same provider.

```quint
pure def canFailoverTo(q: QuotaState, targetAccountId: str): bool =
  targetAccountId != ""
    and targetAccountId != q.activeAccountId
    and isAccountReady(q.accounts, targetAccountId)
    and (
      q.allowCrossProviderFailover
        or q.activeAccountId == ""
        or accountProvider(q.accounts, targetAccountId) == accountProvider(q.accounts, q.activeAccountId)
    )

pure def failoverTo(q: QuotaState, targetAccountId: str): QuotaState = {
  ...q,
  activeAccountId: targetAccountId,
  blockedReason: "",
  failoverCount: q.failoverCount + 1
}
```

### Disabling an account removes it from active selection

Accounts in either `Ready` or `Cooldown` can be disabled; disabling the active account fails over respecting `allowCrossProviderFailover` or blocks on `QuotaExhausted`.

```quint
pure def canDisableAccount(q: QuotaState, accountId: str): bool =
  isAccountDisableable(q.accounts, accountId)

pure def disableAccount(q: QuotaState, accountId: str): QuotaState = {
  val nextAccounts = q.accounts.listMap(a =>
    if (a.accountId == accountId) { ...a, status: Disabled }
    else a
  )
  val activeStillReady = q.activeAccountId != "" and isAccountReady(nextAccounts, q.activeAccountId)
  val failedProvider = accountProvider(q.accounts, if (q.activeAccountId != "") q.activeAccountId else accountId)
  val nextActive =
    if (activeStillReady) q.activeAccountId
    else selectFailoverTarget(nextAccounts, failedProvider, q.allowCrossProviderFailover)
  {
    ...q,
    accounts: nextAccounts,
    activeAccountId: nextActive,
    blockedReason: if (nextActive == "" and nextAccounts.length() > 0) "QuotaExhausted" else ""
  }
}
```

### An active account is always registered and ready

```quint
pure def alwaysActiveAccountIsReady(q: QuotaState): bool =
  q.activeAccountId == "" or isAccountReady(q.accounts, q.activeAccountId)
```

### Clock, failover count, usage, and limits are always well-formed

```quint
pure def alwaysWellFormedQuotaState(q: QuotaState): bool =
  q.clock >= 0
    and q.failoverCount >= 0
    and q.accounts.every(a =>
      a.fiveHourUsed >= 0 and a.weeklyUsed >= 0 and a.fiveHourLimit > 0 and a.weeklyLimit > 0
    )
```

### Ready accounts are always strictly within both 5-hour and weekly limits

No account that has reached or exceeded either its 5-hour limit or its weekly limit can be in the `Ready` state.

```quint
pure def alwaysReadyAccountsWithinLimits(q: QuotaState): bool =
  q.accounts.every(a =>
    a.status == Ready implies (a.fiveHourUsed < a.fiveHourLimit and a.weeklyUsed < a.weeklyLimit)
  )
```

### Registered account IDs are always unique

Discovered by the proof: without recording that every account entry has a distinct `accountId`, failover and provider-scoped lookups could not be proved to preserve provider isolation across account updates.

```quint
pure def alwaysUniqueAccountIds(q: QuotaState): bool =
  q.accounts.every(a => q.accounts.select(b => b.accountId == a.accountId).length() == 1)
```

### Clock and failover count never decrease across steps

```quint
pure def stepMonotonicClockAndFailovers(before: QuotaState, after: QuotaState): bool =
  after.clock >= before.clock and after.failoverCount >= before.failoverCount
```

### Active provider never changes across steps while cross-provider failover is disabled

```quint
pure def stepCrossProviderRespected(before: QuotaState, after: QuotaState): bool =
  (not(before.allowCrossProviderFailover)
    and not(after.allowCrossProviderFailover)
    and before.activeAccountId != ""
    and after.activeAccountId != "")
    implies (accountProvider(after.accounts, after.activeAccountId) == accountProvider(before.accounts, before.activeAccountId))
```

### Failover, quota exhaustion, and cooldown recovery are all reachable

```quint
pure def sometimesFailedOver(q: QuotaState): bool =
  q.failoverCount >= 1 and q.activeAccountId != ""

pure def sometimesBlockedOnExhaustion(q: QuotaState): bool =
  q.blockedReason == "QuotaExhausted" and q.activeAccountId == ""

pure def sometimesRecoveredAfterCooldown(q: QuotaState): bool =
  q.clock > 0 and q.accounts.length() >= 1 and q.activeAccountId != ""
```

### Isolated per-account auth profiles keep credentials local and allow optional per-project pinning

Each registered account maps to a deterministic RFC-4122 UUIDv5 local browser profile (`WKWebsiteDataStore(forIdentifier:)`) paired with an isolated CLI profile directory (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, or `AGY_CONFIG_DIR`). Multi-method re-auth (in-app isolated profile, system browser, or official CLI login) enforces an HTTPS-only exact allowlist of official provider auth hosts, never reads or exports raw tokens or cookies, and keeps all provider sessions local to the Mac host. Projects may optionally pin a default account (`pinnedAccountId`) when that account is ready and enabled, falling back cleanly to the quota router pool when unavailable.

```quint
pure def accountProfileReauthAllowed(
  httpsOnly: bool,
  allowlistedHost: bool,
  isolatedProfileDir: bool,
  noRawSecretsExported: bool
): bool =
  httpsOnly and allowlistedHost and isolatedProfileDir and noRawSecretsExported
```
