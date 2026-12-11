# Core Models

Formal state machines owned by `@vibemux/core`:

- [Quota Router](./quota.md) — multi-account 5-hour and weekly quota tracking with deterministic failover across Claude, Codex, and Antigravity profiles.
- [Session Multiplexer](./session.md) — strict 1-root-chat-per-project hierarchy, persistent child sub-agents, `OSC 7501` status transitions, and archival.
- [Worktree Lifecycle](./worktree.md) — disk budget guards, test-gated auto-merge to `develop`, safe WIP backup pushes, and zero-data-loss pruning.
- [Agent Bridge](./bridge.md) — Any-Agent-Through-Any-Agent cross-harness and cross-machine task dispatch with human approval gates and append-only audit.
- [Structured Turns](./turns.md) — T3 structured turn lifecycle, Plan ↔ Build mode, approval gates, idle-only mid-thread provider handoff, conversation-first rollback, branded ship-token secrets, checked ship targets, and typed HTTP endpoints.
- [Agent Status & Orchestration](./agentStatus.md) — unified OSC 7501 status, monotonic turn tracking, owner-only approval gates, wait evaluation, peek toggles, bounded child-busy counts, and checked local voice engine selection.
- [Program Resume Protocol](./resume.md) — open OSC 7577 program resume protocol with per-pane CSPRNG branded tokens, MAC/timestamp ignore vs valid-MAC rejection clearing, escape-sequence immunity, owner-only trust policy, and elevated-root execution gates.
- [Control Plane Operations & Safeguards](./ops.md) — zero-token pre-flight gate scripts, centralized zero-secret-egress MCP auth proxy, undo-close grace timer with live PTY retention, keep-awake activity release, and bounded opt-in always-resume.
