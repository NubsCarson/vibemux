---
name: vibemux
description: Operate the vibemux Agent Multiplexer & Swarm Control Plane via its scriptable JSON CLI (`--json`) or MCP server (`vibemux mcp serve` / `POST /mcp`) to manage 1-root-chat-per-project sessions, persistent child sub-agents, OSC 7501 status signals, cross-agent/cross-machine `@mention` dispatch, official CLI quota failover, safe zero-data-loss git worktrees, and attached `nubstack`/`smthrs`/`bluebox` MCP servers.
---

# vibemux Agent Skill

`vibemux` orchestrates real official coding harnesses (`claude`, `codex`, `agy`, `shell`, `docker`) inside persistent PTY sessions, isolated git worktrees, and optional remote mesh nodes — with **zero custom LLM harness bloat**. Every core state machine (`Quota`, `Session`, `Worktree`, `Bridge`, `UiNav`) is formally proved in Dafny 4.11 (138/138 obligations) and persisted in SQLite WAL + FTS5.

## 1. Two Equal Control Surfaces: JSON CLI or MCP

### Option A: Scriptable JSON CLI (`--json`)

Run via `vibemux <command> --json` (or `pnpm cli <command> --json` inside the repository). Every command outputs structured `{ "ok": true, "command": "...", "data": ... }` on stdout, or `{ "ok": false, "command": "...", "error": "...", "data": ... }` with a non-zero exit code.

Environment variables recognized by every daemon-talking command (and automatically injected into every spawned PTY session alongside `$VIBEMUX_SESSION` and `$VIBEMUX_PROJECT`):
- `VIBEMUX_PORT` — daemon port (default `4390`, coexists cleanly with `bluebox` on `:4290`)
- `VIBEMUX_HOST` — daemon host (default `127.0.0.1`)
- `VIBEMUX_URL` — full base URL override (also injected into every PTY so child scripts and agents know how to reach the control plane)
- `VIBEMUX_SESSION` / `VIBEMUX_PROJECT` — current session and project IDs injected into every spawned PTY
- `VIBEMUX_TOKEN` — Bearer token for non-loopback or authenticated listeners
- `VIBEMUX_HOME` — persistent data directory (default `~/.vibemux`)

Install this skill automatically into Claude Code, Codex, and Agents directories (`~/.claude/skills/vibemux/SKILL.md`, `~/.codex/skills/vibemux/SKILL.md`, `~/.agents/skills/vibemux/SKILL.md`):
```bash
vibemux skill setup --dry-run --json
vibemux skill setup --targets claude,codex,agents --json
```

Start or verify the daemon:
```bash
vibemux daemon start --port 4390 --data-dir ~/.vibemux --json
vibemux daemon status --json
vibemux daemon health --json
vibemux daemon stop --data-dir ~/.vibemux --json
```

### Option B: MCP (`stdio` or Streamable HTTP)

Attach `vibemux` directly to Antigravity, Claude Code, Codex, or AlphaPhone:
- **Local stdio:** `vibemux mcp serve --data-dir ~/.vibemux` (or `pnpm cli mcp serve`)
- **Streamable HTTP:** `POST http://127.0.0.1:4390/mcp` (stateless JSON-RPC 2.0; returns `405` for non-POST)

All 13 MCP tools mirror the control plane:
`vibemux_status`, `vibemux_ls`, `vibemux_spawn`, `vibemux_send`, `vibemux_capture`, `vibemux_ask`, `vibemux_search`, `vibemux_quota`, `vibemux_worktrees`, `vibemux_bridge_dispatch`, `vibemux_bridge_approve`, `vibemux_diff`, `vibemux_rollback`.

## 2. 1-Root-Chat-Per-Project, Child Sub-Agents, Permission Modes & Prompt Queueing

`vibemux` enforces a strict formally verified tree: every project owns **one canonical root session** (never archivable) plus zero or more persistent child sub-agent sessions.

```bash
# Register a project (atomically creates its root session)
vibemux project add myapp /path/to/myapp --harness claude --json
vibemux project ls --json

# Spawn a child sub-agent with an official CLI permission preset (supervised | auto-edits | full-access | plan)
vibemux spawn --project myapp --harness codex --permission-mode auto-edits --worktree /path/to/myapp/.worktrees/feat-auth --json
vibemux ls --project myapp --json

# Send a prompt (mode: auto | queue | immediate) or manage mid-run queued prompts
vibemux send <sessionId> "Implement OAuth callback tests" --mode auto --json
vibemux send <sessionId> "Also add PKCE negative cases" --mode queue --json
vibemux send <sessionId> --steer <queueId> --json
vibemux send <sessionId> --cancel <queueId> --json

# Spawn a one-shot command, wait over SSE until done, and return scrubbed output in one call
vibemux run --project myapp --command "pnpm test" --wait --until done --timeout 120 --lines 200 --json

# Send raw terminal control or navigation keys (Enter, Escape, Tab, C-c, C-d, C-z, Up, Down, Left, Right, Backspace, Space)
vibemux send-key <sessionId> C-c --json
vibemux send-key <sessionId> Enter --json

# Capture secret-scrubbed output & search active + archived chats via FTS5
vibemux capture <sessionId> --lines 200 --json
vibemux search "OAuth callback" --json
```

### Hidden Git Turn Checkpoints, Per-Turn Diff & Isolated Rollback

Before every prompt (`pre-prompt`) and on `OSC 7501` turn completion (`turn-complete`), `vibemux` records a hidden git ref (`refs/vibemux/checkpoints/<sessionId>/<turn>`) without polluting your working branches or git index.

```bash
# List captured turn checkpoints for a session
vibemux checkpoints <sessionId> --json

# Inspect per-turn or working-tree numstat + secret-scrubbed unified diff
vibemux diff <sessionId> --from 1 --to 2 --json

# Roll back an isolated worktree to an earlier turn (refuses with HTTP 409 WORKTREE_SHARED if another live session shares the worktree)
vibemux rollback <sessionId> 1 --json
```

**Rule for agents:** Never force-reset a shared worktree. If `vibemux rollback <sessionId> <turn>` returns `HTTP 409 WORKTREE_SHARED`, stop or isolate the peer session sharing that worktree before retrying.

## 3. OSC 7501 Program Status Protocol & Event-Driven Waiting

Never poll in a tight sleep loop. Sessions support the full Mitchell Hashimoto / Rex `OSC 7501` wire protocol (colon-separated `key=value` pairs with Base64-encoded `msg`, plus `OSC 7501 ; ?` -> `OSC 7501 ; ok` feature queries, as well as compact semicolon/bare forms) and broadcast state transitions over SSE (`GET /api/events`):

```text
ESC ] 7501 ; state=blocked:kind=permission:app=terraform:id=step1:progress=42:msg=QXBwbHkgMyB0byBhZGQsIDEgdG8gY2hhbmdlLCAwIHRvIGRlc3Ryb3k/ ESC \
```

| State | Wire Values | Meaning |
| --- | --- | --- |
| `idle` | `idle`, `clear` | Ready for input |
| `working` | `working` (`progress=0..100`) | Actively executing |
| `blocked` | `blocked`, `error`, `failed` | Blocked — **non-empty `msg=` reason required** (Base64 UTF-8 up to 2048 B or plain text) |
| `done` | `done`, `finished` | Sub-agent or command finished |

Feature detection query `\x1b]7501;?\x1b\\` (or BEL `\x07`) receives `\x1b]7501;ok\x1b\\` directly from the daemon PTY decoder.

Block cleanly over `/api/events` SSE until a session finishes or needs attention:
```bash
vibemux wait <sessionId> --until idle,done,blocked --timeout 120 --json
```
Exit code `124` indicates a timeout.

## 4. Any Agent Through Any Agent (`@mention` & Mesh Bridge)

Route tasks between local harnesses (`@claude`, `@codex`, `@agy`) or across remote mesh nodes (`Mac`, `WindowsGpu`, `LinuxVps`, `RaspberryPi`, `DockerSwarm`) with idempotency keys and optional human approval gates:

```bash
# Register a remote node on your Tailnet or LAN with explicit capability allowlist (deny-by-default 403 CAPABILITY_DENIED)
vibemux node add --id win-gpu --name "Windows 4090" --kind WindowsGpu --endpoint https://win-gpu.tailnet.ts.net:4390 --capabilities claude,codex --json
vibemux node policy win-gpu --online true --capabilities claude,codex --json

# Generate a single-use Tailscale/LAN mobile QR pairing code (secret stays in #pair= URL fragment)
vibemux pair --json

# Route via @mention inside any active session
vibemux send <sessionId> "@codex Review the SQLite schema migration" --json
vibemux send <sessionId> "@win-gpu Run the CUDA benchmark suite" --json

# One-shot dispatch (auto-selects bridge dispatch or project session mention)
vibemux ask "Audit auth middleware" --target codex --project myapp --json
vibemux ask "Run production migration check" --target win-gpu --approval --json

# Approve or reject human-gated bridge tasks (human-only `ActorHuman` via CLI or Control Plane PWA — MCP `ActorAgent` self-approval is formally refused!)
vibemux node ls --json
vibemux node approve <taskId> --json
vibemux node reject <taskId> --json
```

**Human-only approval rule:** The verified `Bridge` state machine enforces `ActorHuman` on every approval and rejection (`alwaysHumanOnlyDecisions`). Agents calling MCP `vibemux_bridge_approve` are identified as `ActorAgent` and are formally refused; wait for a human to approve via `vibemux node approve <taskId>` or the desktop/mobile PWA.

## 5. Multi-Account Quota Profiles & Same-Worktree Failover

`vibemux` isolates official CLI auth profiles using official environment variables (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `AGY_ACCOUNT` / `AGY_CONFIG_DIR`) — never scraping session cookies or proxying private APIs. When an account hits a 5-hour or weekly rate limit, `vibemux` writes a `0o600` secret-scrubbed handoff checkpoint (git diff + recent transcript) and seamlessly restarts the session on the **same worktree** with the next ready account.

```bash
vibemux account add --id claude-work --provider claude --label "Work Max" --profile-dir ~/.claude-work --cap-5h 100 --cap-weekly 500 --json
vibemux account add --id claude-personal --provider claude --label "Personal" --profile-dir ~/.claude-personal --cap-5h 100 --cap-weekly 500 --json
vibemux account policy --cross-provider true --json

vibemux quota --json
vibemux quota rate-limit claude-work --cooldown 1800 --window 5h --json
```

## 6. Zero-Data-Loss Git Worktree Lifecycle

The formally proved `Worktree` state machine enforces disk floors, active worktree caps, test-gated merges to `develop`, and **refuses with HTTP 409 (`MACHINE_REJECTED`)** if you attempt to prune any dirty or unmerged worktree without a verified backup SHA.

```bash
# Discover managed and rogue (.claude/.codex/.agy) worktrees
vibemux worktree scan --root /path/to/myapp --json
vibemux worktree ls --json

# Verify clean worktree using fixed preset targets only (quick | check | ios | android | browser; invalid targets return HTTP 400 INVALID_VERIFY_TARGET)
vibemux worktree verify <worktreeId> --target quick --json

# Test-gated merge to develop
vibemux worktree merge <worktreeId> --json

# Safe secret-scanned backup bundle into ~/.vibemux/attic/ before pruning dirty worktrees
vibemux worktree backup <worktreeId> --json
vibemux worktree prune <worktreeId> --json
```

**Rule for agents:** If `vibemux worktree prune <id>` fails with HTTP `409`, **never** delete the directory with `rm -rf`. Run `vibemux worktree backup <id>` (which scans staged diffs for leaked secrets and verifies an attic git bundle + SHA-256) and then retry `vibemux worktree prune <id>`.

## 7. Attaching External MCP Servers (`nubstack`, `smthrs` & `bluebox`)

Attach external vaults, durable workflow engines, and your local `bluebox` Voice OS / Agent Phone cleanly over MCP without vendoring them (`vibemux` defaults to `:4390` so it coexists cleanly with `bluebox` on `:4290`):

```bash
# Local nubstack vault over stdio (zero OAuth dance)
vibemux mcp attach --kind nubstack --name personal-vault --transport stdio --target "nubstack mcp --data-dir ~/.nubstack --grant default --actor vibemux" --json

# Remote or local nubstack Streamable HTTP MCP
vibemux mcp attach --kind nubstack --name team-vault --transport http --target "http://127.0.0.1:4100/mcp" --json

# Smithers (smthrs) durable workflow engine over stdio MCP
vibemux mcp attach --kind smthrs --name smithers --transport stdio --target "smthrs mcp serve" --json

# Local Bluebox Voice OS & Agent Phone over Streamable HTTP (probes /health on :4290)
vibemux mcp attach --kind bluebox --name bluebox --transport http --target "http://127.0.0.1:4290/mcp" --json

# Local Bluebox Voice OS over stdio MCP
vibemux mcp attach --kind bluebox --name bluebox-stdio --transport stdio --target "bluebox mcp --stdio --data-dir ~/.bluebox" --json

vibemux mcp ls --json
```
