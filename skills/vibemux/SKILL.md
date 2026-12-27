---
name: vibemux
description: 100% agent-agnostic skill to operate the vibemux Agent Multiplexer & Swarm Control Plane (default :4390) via its scriptable JSON CLI (`--json`) or 18-tool MCP server (`mcp serve` / `POST /mcp`) — managing 1-root-chat-per-project sessions, child sub-agents, OSC 7501 & OSC 7577 protocols, zero-token gateScript, centralized /mcp/up/:name auth proxy, Prompt Cache frost dial, Always-Resume + Keep-Awake, Dev Server scanner, Undo-Close grace timer, optional Rex & Herdr (hc) bridges, Bluebox + Hex v3.8.1 voice, hidden git checkpoints, quota failover, and zero-data-loss git worktrees while strictly honoring human approval gates.
---

# vibemux Agent Skill

`vibemux` is a **100% MIT-licensed, 100% agent-agnostic** Agent Multiplexer & Swarm Control Plane built on **Vibestack v0.7.2**, **VibeLang / Effect 4**, **Node 26 `node:sqlite` (WAL + FTS5)**, and **536/536 Dafny 4.11 formally proved obligations** (`0` sorry, `0` unproved across 9 verified models). It orchestrates real official coding harnesses (`claude`, `codex`, `agy`, `opencode`, `shell`, `docker`) inside persistent PTY sessions, isolated git worktrees, native macOS Metal GPU `GhosttyKit` (`~/Applications/Vibemux.app`), and optional remote mesh nodes — with **zero custom LLM harness bloat** and **zero TOS-breaking proxies**.

**Works Everywhere:** Designed natively for **Claude Code, Codex, Antigravity, OpenClaw, Hermes, ElizaOS v4**, and any CLI or MCP client.

---

## 0. Zero-Touch Agent Onboarding

When connecting to `vibemux` for the first time (whether invoked locally or via `GET http://127.0.0.1:4390/SKILL.md` / `GET http://127.0.0.1:4390/.well-known/agent-skills/vibemux/SKILL.md`):

1. **Run single-shot 9-point readiness diagnostics (`doctor --json`):**
   ```bash
   vibemux doctor --json
   # Inside a repository checkout (without global bin on PATH):
   pnpm cli doctor --json
   ```
   Flags: `--url <daemonUrl>` (default `http://127.0.0.1:4390`), `--data-dir ~/.vibemux`, `--home <dir>`, `--bluebox-url http://127.0.0.1:4290/health`, `--token <token>`.
   Verifies:
   - Node ≥26, daemon `:4390` reachability/auth, `~/.vibemux/admin.token` (`0600` non-symlink), official CLIs (`claude`, `codex`, `agy`, `opencode`, `git`, `python3`)
   - Ecosystem health: Bluebox `:4290` + Nubstack CLI (`~/.local/bin/nubstack` / `PATH`) & `~/.nubstack/nubstack.db` vault health
   - Optional bridges: `rex`, `herdr-core` (`hc`), and `hex` (version, `hex mcp`, loopback local HTTP `POST /processing`)
   - `keepAwake` (`/usr/bin/caffeinate` support + live daemon status)
   - Installed `SKILL.md` across `claude`, `codex`, `agents`
   - Native macOS app (`~/Applications/Vibemux.app`) and real Metal GPU `GhosttyKit` (`_ghostty_init` symbol verification via `nm`)
2. **Start the persistent daemon if offline (default `:4390`, coexists with Bluebox `:4290` & Nubstack `:4180`):**
   ```bash
   vibemux daemon start --port 4390 --data-dir ~/.vibemux --json
   vibemux daemon health --json
   ```
3. **Zero-config loopback `~/.vibemux/admin.token` auto-discovery:**
   - When neither `--token` nor `VIBEMUX_TOKEN` is set **and** the resolved daemon URL is strictly loopback (`127.0.0.1`, `localhost`, `::1`, `[::1]`), the CLI safely reads `<dataDir>/admin.token` (mode `0o600`) **only** when `lstat` verifies it is a regular non-symlink file contained inside `dataDir`.
   - For non-loopback targets (LAN / Tailscale / remote), the CLI **never** reads `admin.token`; set `VIBEMUX_TOKEN` in the environment (or pass `--token`).
4. **Install/sync this skill globally so future sessions know `vibemux` automatically:**
   ```bash
   vibemux skill install --dry-run --json
   vibemux skill install --targets claude,codex,agents --json
   # Alias: vibemux skill setup
   ```
   Copies `skills/vibemux/SKILL.md` into `~/.claude/skills/vibemux/SKILL.md`, `~/.codex/skills/vibemux/SKILL.md`, and `~/.agents/skills/vibemux/SKILL.md` (refuses symlinks).
5. **Connect MCP (`stdio` or Streamable HTTP — 18 Tools):**
   - **Local `stdio` MCP:**
     ```bash
     node /path/to/vibemux/packages/cli/src/main.ts mcp serve --data-dir ~/.vibemux
     # Or if vibemux is on PATH:
     vibemux mcp serve --data-dir ~/.vibemux
     ```
   - **Streamable HTTP MCP:**
     `POST http://127.0.0.1:4390/mcp` (stateless JSON-RPC 2.0; returns `405` for non-POST; non-loopback requires `Authorization: Bearer $VIBEMUX_TOKEN` or a paired `vbm_*` token).

---

## Hard Safety Rules (NEVER Violate)

1. **NEVER attempt to bypass `ActorHuman` on `vibemux_bridge_approve` or escalate Safety Postures.** The formally proved `AgentBridge` state machine (`65/65` Dafny obligations) restricts task approval/rejection and safety posture changes (`paranoid | supervised | autonomous`) strictly to `ActorHuman`. MCP callers are authenticated as `ActorAgent` and are refused with `403 HUMAN_APPROVAL_REQUIRED`. Under `paranoid`, ALL bridge tasks enter `pending_approval`; under `supervised` (default), `requiresApproval` is honored; under `autonomous` (enabled ONLY by `ActorHuman`), tasks to online capable nodes auto-queue. When a task enters `pending_approval`, pause and ask the human to approve via `vibemux node approve <taskId>` or the macOS/iOS/Web UI.
2. **NEVER bypass Bluebox's Safety Airgap or Hex Loopback Isolation.** Bluebox (`:4290`) and Hex local HTTP (`local-api.json` / `VIBEMUX_HEX_LOCAL_API_URL`) stay strictly loopback-only (`http://127.0.0.1`, `http://localhost`, `http://[::1]`; non-loopback targets fail closed with `403 BLUEBOX_LOOPBACK_ONLY` / `403 HEX_LOOPBACK_ONLY`). `/api/voice/*` ONLY proxies read-only Bluebox Voice OS endpoints (`/health`, `/voices`, `/tts/bytes`, `/stt/transcribe`) and NEVER proxies `/call*`, `/allowlist*`, `/voices/clone`, `/oauth*`, or `/console`.
3. **NEVER leak raw MCP upstream secrets, `OSC 7577` HMAC tokens, or `VIBEMUX_TOKEN`.** Centralized `/mcp/up/:name` upstreams (`OpsSafeguards`, `54/54` Dafny obligations) inject auth headers strictly server-side with zero raw secrets exposed in snapshots, API responses, or PTY envs. `OSC 7577` tokens (`Osc7577Resume`, `48/48` Dafny obligations) stay per-pane sealed and never appear in API/MCP outputs. `VIBEMUX_TOKEN` and `VIBEMUX_ADMIN_*` are stripped from child PTYs and `gateScript` runs; SSE query-string `?token=` is blocked with `401 QUERY_TOKEN_FORBIDDEN`.
4. **NEVER force-remove or push/prune dirty worktrees without an attic backup.** If `vibemux worktree prune <id>` returns HTTP `409 MACHINE_REJECTED`, **never** run `rm -rf` or `git worktree remove --force`. Run `vibemux worktree backup <id>` and retry `prune`. Only pass `--push <remote>` when the human explicitly asks to push.
5. **NEVER force-reset a shared worktree or bypass `OSC 7577` trust rules.** If `vibemux rollback <sessionId> <turn>` returns `409 WORKTREE_SHARED`, stop or isolate peer sessions first. Never execute unapproved or elevated-root `OSC 7577` resume commands unless trust rules and explicit opt-in permit it.
6. **NEVER pass custom shell commands to worktree verification or bypass official CLI isolation.** `worktree verify` accepts preset targets only (`quick | check | ios | android | browser`). Always use official CLI profile vars (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `AGY_ACCOUNT` / `AGY_CONFIG_DIR`).

---

## 1. Environment Variables & JSON Envelope

Every `--json` command emits `{ "ok": true, "command": "<name>", "data": ... }` on stdout, or `{ "ok": false, "command": "<name>", "error": "...", "data": ... }` with a non-zero exit code.

- `VIBEMUX_PORT` — daemon TCP port (default `4390`; coexists cleanly with `bluebox` `:4290` and `nubstack` `:4180`)
- `VIBEMUX_HOST` — daemon host (default `127.0.0.1`)
- `VIBEMUX_URL` — explicit daemon base URL override (also injected into every spawned PTY)
- `VIBEMUX_TOKEN` — Bearer token for non-loopback listeners (loopback auto-discovers `~/.vibemux/admin.token` when unset)
- `VIBEMUX_HOME` — persistent data directory (default `~/.vibemux`)
- `VIBEMUX_BLUEBOX_URL` — optional loopback-only `http:` Bluebox base URL override for `/api/voice/*`
- `VIBEMUX_HEX_BIN`, `VIBEMUX_HEX_LOCAL_API_URL`, `VIBEMUX_HEX_LOCAL_API_TOKEN`, `VIBEMUX_HEX_LOCAL_API_FILE` — optional overrides for Hex v3.8.1 CLI & loopback local HTTP `POST /processing`
- `VIBEMUX_REX_BIN` / `REX_BIN_DIR` — optional override for `rex` bridge binary
- `VIBEMUX_HERDR_BIN` / `VIBEMUX_HC_BIN` / `HERDR_BIN_DIR` — optional override for `herdr-core` (`hc`) bridge binary
- `VIBEMUX_TAILSCALE_BIN`, `VIBEMUX_WEBSOCKIFY_BIN`, `VIBEMUX_NOVNC_WEB` — optional overrides for read-only Remote & Screen readiness probes
- `VIBEMUX_NODE_TOKEN_<NORMALIZED_ID>` — optional per-node Bearer token forwarded on outbound HTTP mesh dispatch
- `VIBEMUX_SESSION` / `VIBEMUX_PROJECT` (and `VIBEMUX_SESSION_ID` / `VIBEMUX_PROJECT_ID`) — automatically injected into every spawned PTY
- `VIBEMUX_GATE_STATE_FILE` — persistent per-automation state file path injected into zero-token `gateScript` runs

---

## 2. Exact CLI Command & Flag Reference

*(Run as `vibemux <cmd>` when on `PATH`, or `pnpm cli <cmd>` / `node packages/cli/src/main.ts <cmd>` inside the repo.)*

### Diagnostics, Live Status & Daemon Lifecycle
```bash
vibemux doctor [--url http://127.0.0.1:4390] [--data-dir ~/.vibemux] [--home <dir>] [--bluebox-url http://127.0.0.1:4290/health] [--token <tok>] --json
vibemux remote status [--url http://127.0.0.1:4390] --json
vibemux remote screen-setup [--bind loopback|tailscale] [--bind-host <ip>] [--novnc-port 6080] [--https-port 6443] --json
vibemux status --agents [--url <url>] --json          # Blocked-first live agents + Prompt Cache frost dial + Dev Server ports + child alerts + Keep-Awake
vibemux daemon start [--port 4390] [--host 127.0.0.1] [--data-dir ~/.vibemux] [--ui-dir apps/app/dist] [--token <tok>] --json
vibemux daemon status [--url <url>] --json
vibemux daemon health [--url <url>] --json
vibemux daemon stop [--data-dir ~/.vibemux] --json
vibemux service print [--systemd|--launchd] [--host 127.0.0.1] [--port 4390] --json
```

### Projects, Sessions, `wait`, `put`, `close`, `undo-close`, `notifyOnCompletion` & `alwaysResume`
Every project owns **one canonical un-archivable root session** plus zero or more persistent child sub-agent sessions (`SessionMux`, `27/27` Dafny obligations):

```bash
# Register or list projects (atomically creates the project's root session)
vibemux project add myapp /path/to/myapp --harness claude --branch develop --json
vibemux project ls --json

# List active (or --archived) sessions
vibemux ls [--project myapp] [--archived] --json

# Spawn a persistent child sub-agent with completion wakeup & bounded always-resume watchdog
# --harness: claude | codex | agy | opencode | shell | docker
# --permission-mode: supervised | auto-edits | full-access | plan
vibemux spawn --project myapp --harness codex --permission-mode auto-edits \
  --worktree /path/to/myapp/.worktrees/feat-auth [--parent <sid>] [--account <id>] \
  [--model-connection <id>] [--branch <br>] [--docker-image <img>] \
  [--notify-on-completion] [--always-resume] [--no-pty] --json

# Spawn a one-shot command, wait over /api/events SSE, and capture scrubbed output in one call
vibemux run --project myapp --command "pnpm test" --wait --until done --timeout 120 --lines 200 --json

# Send a prompt (--mode: auto | queue | immediate | raw) or steer/cancel queued prompts
vibemux send <sessionId> "Implement token rotation tests" --mode auto --json
vibemux send <sessionId> "Add negative PKCE cases" --mode queue --json
vibemux send <sessionId> --steer <queueId> --json
vibemux send <sessionId> --cancel <queueId> --json
vibemux send <sessionId> "partial text" --no-submit --paste --json
vibemux send <sessionId> "q" --mode raw --json

# Race-free agent orchestration: put wakes waiters cleanly; wait never sleep-polls
vibemux put <sessionId> "Review the diff and report back" [--from <senderSessionId>] [--no-submit] --json
vibemux wait <sessionId> [--after-turn 3] [--output "PASS"] [--children] [--timeout 180000] [--waiter-session <sid>] --json
vibemux wait <sessionId> --until idle,done,blocked --timeout 120 --json   # Legacy SSE mode (exit 124 on timeout)

# Soft close into undo-close grace buffer (default 60s, PTY stays alive until expiry) & instant restore
vibemux close <sessionId> [--grace 60] [--immediate] --json
vibemux undo-close <sessionId> --json

# Attachments, interactive raw TTY attach, raw keys, capture & FTS5 search
vibemux attach <sessionId> /path/to/screenshot.png [--mime image/png] [--filename shot.png] --json
vibemux attach-pty <sessionId> [--watch] [--reclaim] [--url http://127.0.0.1:4390] [--token <tok>]
vibemux send-key <sessionId> C-c --json   # Enter|Escape|Tab|C-c|C-d|C-z|Up|Down|Left|Right|Backspace|Space
vibemux capture <sessionId> --lines 200 [--max-chars 65536] --json
vibemux search "token rotation" --limit 25 --json
```

### OSC 7577 Program Resume & Optional `rex` / `herdr-core` (`hc`) Bridges
```bash
# Inspect verified OSC 7577 program resume state & trust-rule policy (never prints raw tokens)
vibemux resume status <sessionId> --json
vibemux resume rules --json

# Optional Rex terminal multiplexer bridge (standalone-safe when rex is absent)
vibemux rex status --json
vibemux rex ls --json

# Optional herdr-core (hc) bridge for spaces/tabs/panes (standalone-safe when hc is absent)
vibemux herdr status --json
vibemux herdr ls --json
```

### Centralized MCP Auth Proxy (`/mcp/up/:name`), External MCP Servers & Skill Sync
```bash
# Centralized MCP auth proxy: server-side auth injection, zero raw secrets in agent envs/snapshots
vibemux mcp up ls --json
vibemux mcp up add --name github --target https://api.githubcopilot.com/mcp --auth bearer --token-env GITHUB_TOKEN --json
vibemux mcp up add --name custom-api --target https://mcp.example.com --auth header --header-name X-API-Key --token-env MY_KEY --json
vibemux mcp up rm github --json

# Local stdio MCP server & external ecosystem MCP server attachments
vibemux mcp serve --data-dir ~/.vibemux
vibemux mcp ls --json
vibemux mcp attach --kind bluebox --name bluebox --transport http --target "http://127.0.0.1:4290/mcp" --json
vibemux mcp attach --kind nubstack --name vault --transport stdio --target "nubstack mcp --data-dir ~/.nubstack --grant default --actor vibemux" --json
vibemux mcp attach --kind smthrs --name smithers --transport stdio --target "smthrs mcp serve" --json

# Skill inspection & global installation
vibemux skill path --json
vibemux skill print
vibemux skill install [--dry-run] [--targets claude,codex,agents] [--home <dir>] --json
```

### Pinned `Vibe Coordinator`, Real Local Chats Discovery & Read-Only Nubstack `@vault`
```bash
vibemux coordinator [status] --json
vibemux coordinator brain auto|claude|codex --json
vibemux coordinator ask "Summarize active repos, quotas, and pending approvals" [--mode steer|queue|raw] --json

vibemux chats ls [--source all|antigravity|claude|codex] [--limit 30] --json
vibemux chats read <antigravity|claude|codex> <id> [--max-messages 120] --json
vibemux chats resume <claude|codex> <id> [--cwd /path/to/repo] [--permission-mode supervised] --json
vibemux chats handoff <antigravity|claude|codex> <id> [--prompt "Continue fixing tests"] --json

vibemux vault [status] --json
vibemux vault search "auth token" [--limit 12] [--include-secrets true|false] --json
```

### Hidden Git Turn Checkpoints, Quotas, Zero-Data-Loss Worktrees & Mesh
```bash
# Hidden git turn checkpoints (refs/vibemux/checkpoints/<sessionId>/<turn>)
vibemux checkpoints <sessionId> --json
vibemux diff <sessionId> [--from 1] [--to 2] --json
vibemux rollback <sessionId> 1 --json   # 409 WORKTREE_SHARED if shared

# Official CLI accounts & rolling 5h/weekly quota failover
vibemux account add --id claude-work --provider claude --label "Work Max" --profile-dir ~/.claude-work --cap-5h 100 --cap-weekly 500 --json
vibemux account ls --json
vibemux account policy --cross-provider true --json
vibemux quota status --json
vibemux quota usage claude-work --tokens 10 --window 5h --json
vibemux quota rate-limit claude-work --cooldown 1800 --window 5h --json

# Zero-data-loss git worktrees
vibemux worktree scan [--root /path/to/myapp] --json
vibemux worktree ls --json
vibemux worktree create --project myapp --branch feat/auth [--base develop] --json
vibemux worktree verify <worktreeId> --target quick --json   # quick | check | ios | android | browser
vibemux worktree merge <worktreeId> --json
vibemux worktree backup <worktreeId> [--push <remote>] --json
vibemux worktree prune <worktreeId> --json   # 409 MACHINE_REJECTED if dirty/unmerged without backup SHA

# Mesh nodes, cross-agent dispatch, human-only approvals, posture, config & QR pairing
vibemux node add --id win-gpu --name "Windows GPU" --kind WindowsGpu --endpoint https://win-gpu.tailnet.ts.net:4390 --capabilities claude,codex --json
vibemux node pair-peer "http://100.64.0.12:4390/#pair=<b64url>" [--id mac-studio] [--name "Mac Studio"] [--kind Mac] --json
vibemux node ping [nodeId] --json
vibemux node bootstrap pi-lab --kind RaspberryPi --json
vibemux node screen mac-studio vnc://100.64.0.12 --json        # Validates safe Tailscale/loopback URL (refuses 0.0.0.0 & non-http(s)/vnc schemes)
vibemux node screen local auto [--https] --json                # Auto-saves Tailscale vnc://<ip> (or MagicDNS HTTPS noVNC URL with --https)
vibemux node policy win-gpu --online true --capabilities claude,codex --json
vibemux node ls --json
vibemux node ssh-hosts --json
vibemux node ssh vps-box [--project <id>] [--command "uname -a"] --json

vibemux ask "Audit auth middleware" --target codex --project myapp --json
vibemux ask "Run CUDA eval suite" --target win-gpu --harness codex --approval --idempotency-key eval-01 --json
vibemux node approve <taskId> --json
vibemux node reject <taskId> --json
vibemux posture [paranoid|supervised|autonomous] --json
vibemux config show --json
vibemux config set-webhook https://ntfy.sh/my-vibemux [--bearer <tok>] [--on-blocked true] [--on-approval true] [--on-done false] --json
vibemux config init-lua [--file /path/to/init.lua] [--force] --json
vibemux pair [--base-url https://mac.tailnet.ts.net] --json
```

### Always-On Phone-to-Mac + Screen Control (Tailscale + macOS Screen Sharing + Keep-Awake)
```bash
# 1. Probe Tailscale status/MagicDNS/IPv4, macOS Screen Sharing (:5900), websockify/noVNC & Keep-Awake (read-only, execFile-only)
vibemux remote status --json

# 2. Generate exact Tailscale-only vnc://<tailscale-ip> links (Screens 5 / Jump Desktop / RealVNC)
#    AND loopback/Tailscale-bound websockify + noVNC + Tailscale Serve HTTPS commands (NEVER 0.0.0.0!)
vibemux remote screen-setup --json
vibemux remote screen-setup --bind tailscale --novnc-port 6080 --json

# 3. Save verified Tailscale screen URL onto the local node for 1-tap Mobile PWA launch
vibemux node screen local auto --json
vibemux node screen local auto --https --json

# 4. (Recommended) Publish loopback :4390 privately via Tailscale Serve HTTPS (NEVER tailscale funnel, NEVER 0.0.0.0)
VIBEMUX_TOKEN="$(cat ~/.vibemux/admin.token)" VIBEMUX_TRUST_TAILSCALE_SERVE=1 vibemux daemon start --host 127.0.0.1 --port 4390
tailscale serve --bg --https=4390 http://127.0.0.1:4390

# 5. Pair phone via Tailscale-first QR link (#pair= fragment keeps secret out of logs)
vibemux pair --json
```
*(Enable macOS Screen Sharing in **System Settings → General → Sharing → Screen Sharing → On**, keep Keep-Awake armed, and never bind `websockify`/VNC to `0.0.0.0` or port-forward TCP `5900` publicly.)*

### Local Voice Relay (Bluebox `:4290` + Hex v3.8.1 Local HTTP & `hex mcp`)
```bash
vibemux voice status --json    # Shows Bluebox :4290 + Hex binary, mcp & local HTTP processing status
vibemux voice voices --json
vibemux voice speak --text "All tests passed." [--voice af_heart] [--model paradee-8m|kokoro-82m] [--speed 1.0] [--out reply.wav] --json
vibemux voice transcribe --file audio.wav [--model phonon-2] [--language en] --json
```

---

## 3. Exact 18 MCP Tools (`vibemux mcp serve` & `POST /mcp`)

| Tool | Required Params | Optional Params | Notes |
| --- | --- | --- | --- |
| `vibemux_status` | *(none)* | — | Full control plane snapshot (projects, sessions, quotas, disk, nodes, tasks, MCP attachments, keep-awake, prompt cache). |
| `vibemux_ls` | *(none)* | `projectId`, `includeArchived` | Lists projects, sessions, and detected official harnesses. |
| `vibemux_spawn` | `projectId` | `harness`, `permissionMode`, `accountId`, `modelConnectionId`, `worktreePath`, `branch`, `dockerImage`, `parentId`, `notifyOnCompletion`, `alwaysResume` | Spawns a child session under an existing project. |
| `vibemux_send` | `sessionId`, `text` | `submit`, `paste`, `mode` (`auto\|queue\|immediate`) | Sends input or `@mention` routed prompt as `ActorAgent`. |
| `vibemux_capture` | `sessionId` | `maxChars` (default `16384`) | Returns secret-scrubbed output and `OSC 7501` status. |
| `vibemux_ask` | `prompt` | `sessionId`, `projectId`, `target`, `waitMs` (`0..10000`), `requiresApproval` | Routes to a session, harness, or mesh node (remote nodes default `requiresApproval: true`). |
| `vibemux_search` | `query` | `limit` (default `25`) | SQLite FTS5 search over live & archived transcripts. |
| `vibemux_quota` | *(none)* | `action` (`status\|register\|usage\|rate_limit\|policy`), `accountId`, `provider`, `label`, `profileDir`, `cap5h`, `capWeekly`, `tokens`, `cooldownSeconds`, `window`, `allowCrossProviderFailover` | Inspects/manages quota profiles, usage, cooldown failover, and cross-provider policy. |
| `vibemux_worktrees` | *(none)* | `action` (`list\|scan\|verify\|merge\|backup\|prune`), `worktreeId`, `target` (`quick\|check\|ios\|android\|browser`), `pushRemote` | Preset-only verify (custom `command` rejected `400`), safe backup, zero-data-loss prune (`409`). |
| `vibemux_bridge_dispatch` | `targetNodeId`, `prompt` | `targetHarness`, `sourceHarness`, `idempotencyKey`, `requiresApproval` | Dispatches cross-agent/cross-machine task as `ActorAgent` (remote targets default `requiresApproval: true`). |
| `vibemux_bridge_approve` | `taskId` | `decision` (`approve\|reject`) | **Formally refused for agents (`403 HUMAN_APPROVAL_REQUIRED`).** Only `ActorHuman` (CLI / macOS / iOS / Web UI) may approve or reject. |
| `vibemux_diff` | `sessionId` | `fromTurn`, `toTurn` | Per-turn or working-tree git numstat + secret-scrubbed unified diff. |
| `vibemux_rollback` | `sessionId`, `turn` | — | Rolls back an isolated worktree to a hidden checkpoint turn (`409 WORKTREE_SHARED` if shared). |
| `vibemux_wait` | `sessionId` | `afterTurn`, `output`, `children`, `timeoutMs`, `waiterSessionId` | Race-free wait for turn end, matching output, child completion, or incoming message. |
| `vibemux_put` | `sessionId`, `prompt` | `text`, `submit`, `from` | Sends a prompt or inter-agent message and wakes any active waiter cleanly. |
| `vibemux_agent_status` | *(none)* | — | Live `OSC 7501` + heuristic statuses across all sessions, sorted blocked-first, with prompt cache frost state, dev server ports, child alerts, and keep-awake status. |
| `vibemux_rex_sessions` | *(none)* | `sessionId` | Inspects optional Rex backend status and lists/inspects Rex sessions without requiring Rex. |
| `vibemux_resume_status` | `sessionId` | — | Inspects verified `OSC 7577` program resume record and trust-rule evaluation (never exposes raw tokens). |

---

## 4. Protocols: OSC 7501 Status & OSC 7577 Program Resume

### OSC 7501 Program Status Protocol
Never poll in a tight loop. Sessions parse the full `OSC 7501` wire format (colon-separated `key=value`, Base64 UTF-8 `msg` up to 2048 B) and emit SSE changes on `GET /api/events`:

```text
ESC ] 7501 ; state=blocked:kind=permission:app=terraform:id=step1:progress=42:msg=QXBwbHkgMyB0byBhZGQsIDEgdG8gY2hhbmdlLCAwIHRvIGRlc3Ryb3k/ ESC \
```

| State | Wire Values | Rule |
| --- | --- | --- |
| `idle` | `idle`, `clear` | Ready for input |
| `working` | `working` (`progress=0..100`) | Actively executing (keeps macOS Keep-Awake active) |
| `blocked` | `blocked`, `error`, `failed` | **Non-empty `msg=` reason required** (formally verified; increments parent `blockedChildCount`) |
| `done` | `done`, `finished` | Command or sub-agent finished (triggers `notifyOnCompletion` parent wakeup) |

Feature query `\x1b]7501;?\x1b\\` receives `\x1b]7501;ok\x1b\\`. Use `vibemux wait <sessionId>` or `vibemux_wait` instead of sleep-polling.

### OSC 7577 Authenticated Program Resume
Long-lived terminal programs report resumable argv/cwd with a per-pane CSPRNG token HMAC and timestamp window (`Osc7577Resume`, `48/48` Dafny obligations). Forged or stale reports are ignored without overwriting stored records; malformed valid-MAC reports clear the stored record; restart execution requires trust-rule approval (`GET/PATCH /api/resume/trust-rules`) and refuses elevated-root execution unless explicitly opted in.

---

## 5. HTTP & Discovery Endpoints (Default `http://127.0.0.1:4390`)

- **Agent Skill Discovery:** `GET`/`HEAD` `/SKILL.md`, `/.well-known/agent-skills/vibemux/SKILL.md`
- **MCP & Centralized Auth Proxy:** `POST /mcp` (Streamable HTTP JSON-RPC 2.0, 18 tools), `GET/POST /api/mcp/upstreams`, `DELETE /api/mcp/upstreams/:name`, `POST /mcp/up/:name` (sealed server-side auth header injection)
- **Health, Snapshot, Agent Status, Keep-Awake, Remote & Screen Readiness, Postures & Config:** `GET /api/health`, `GET /api/snapshot`, `GET /api/events` (SSE), `GET /api/agents/status` (includes Prompt Cache frost state, Dev Server ports, `blockedChildCount`, `alwaysResume`, and `keepAwake`), `GET/POST /api/keep-awake`, `GET /api/remote/status` (Tailscale + macOS Screen Sharing `:5900` + `websockify`/noVNC + Keep-Awake), `GET /api/remote/screen-setup`, `GET /api/approvals`, `GET /api/search`, `GET/PUT /api/posture`, `GET/PUT /api/config`
- **Zero-Token Pre-Flight `gateScript` & Automations:** `GET/POST /api/automations`, `POST /api/automations/register`, `PATCH /api/automations/:id/gate`, `POST /api/automations/:id/gate/test`, `POST /api/automations/:id/{pause,resume,fire}`, `GET/POST /api/automations/fusions`
- **Sessions, Orchestration, Undo-Close, Dev Servers, Always-Resume & OSC 7577:** `POST /api/projects`, `GET/POST /api/sessions`, `DELETE /api/sessions/:id` (soft close into undo-close grace buffer), `GET /api/sessions/undo-close`, `POST /api/sessions/:id/undo-close`, `GET /api/sessions/:id/dev-servers`, `GET /api/sessions/:id/preview-urls`, `POST /api/preview/session` + `GET /preview/:port/*`, `POST /api/sessions/:id/always-resume`, `POST /api/sessions/:id/{wait,put,peek}`, `GET /api/sessions/:id/resume`, `POST /api/sessions/:id/resume/execute`, `GET/PATCH /api/resume/trust-rules`, `GET /api/sessions/:id/{capture,stream,checkpoints,diff,attachments,turns}`, `POST /api/sessions/:id/{send,send-key,resize,archive,reopen,stop,rollback,interrupt,switch-provider,approvals/respond}`
- **Optional External Bridges (Zero-Dependency `execFile`-Only):**
  - **Rex:** `GET /api/rex/status`, `GET /api/rex/sessions`, `GET /api/rex/sessions/:id`, `POST /api/rex/blocks/:id/{capture,send}`
  - **Herdr-core (`hc`):** `GET /api/herdr/status`, `GET /api/herdr/sessions`, `POST /api/herdr/panes/:id/{capture,send}`
- **Pinned Vibe Coordinator, Local Chats Discovery & Read-Only Nubstack `@vault`:** `GET /api/coordinator`, `PUT /api/coordinator/brain`, `POST /api/coordinator/send`, `GET /api/chats/discovered`, `GET /api/chats/discovered/:source/:id`, `POST /api/chats/discovered/:source/:id/{resume,handoff}`, `POST /api/chats/antigravity/create`, `PATCH /api/chats/antigravity/:id`, `GET /api/vault/{status,search}`
- **Fleet Mesh, Quotas, Worktrees & Pairing:** `GET/POST /api/nodes`, `POST /api/nodes/{pair-peer,ping}`, `GET /api/nodes/bootstrap-script`, `PUT /api/nodes/:id/screen`, `POST /api/nodes/:id/policy`, `POST /api/bridge/dispatch`, `POST /api/bridge/tasks/:id/{approve,reject}`, `POST /api/accounts`, `POST /api/accounts/policy`, `POST /api/accounts/:id/{rate-limit,usage}`, `POST /api/worktrees`, `POST /api/worktrees/scan`, `POST /api/worktrees/:id/{verify,merge,backup,prune}`, `POST /api/pair/{create,redeem}`
- **Voice Relay (Bluebox `:4290` + Hex v3.8.1 Local HTTP & `hex mcp`):** `GET /api/voice/health` (Bluebox + Hex availability), `GET /api/voice/voices`, `POST /api/voice/speak`, `POST /api/voice/transcribe`, `POST /api/voice/processing` (Hex v3.8.1 local `POST /processing` with graceful local fallback), `GET/PATCH /api/voice/config`, `GET/POST /api/voice/history`
