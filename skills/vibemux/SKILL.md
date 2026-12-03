---
name: vibemux
description: 100% agent-agnostic skill to operate the vibemux Agent Multiplexer & Swarm Control Plane (default :4390) via its scriptable JSON CLI (`--json`) or 13-tool MCP server (`mcp serve` / `POST /mcp`) — managing 1-root-chat-per-project sessions, child sub-agents, OSC 7501 signals, hidden git turn checkpoints, cross-agent/cross-machine `@mention` dispatch, official CLI quota failover, zero-data-loss git worktrees, and attached `bluebox`/`nubstack`/`smthrs` MCP servers while strictly honoring human approval gates.
---

# vibemux Agent Skill

`vibemux` is a **100% MIT-licensed, 100% agent-agnostic** Agent Multiplexer & Swarm Control Plane built on **Vibestack v0.3.0**, **VibeLang / Effect 4**, **Node 26 `node:sqlite` (WAL + FTS5)**, and **138/138 Dafny 4.11 formally proved obligations** (`0` sorry, `0` unproved). It orchestrates real official coding harnesses (`claude`, `codex`, `agy`, `shell`, `docker`) inside persistent PTY sessions, isolated git worktrees, and optional remote mesh nodes — with **zero custom LLM harness bloat** and **zero TOS-breaking proxies**.

**Works Everywhere:** Designed natively for **Claude Code, Codex, Antigravity, OpenClaw, Hermes, ElizaOS v4**, and any CLI or MCP client.

---

## 0. Zero-Touch Agent Onboarding

When connecting to `vibemux` for the first time (whether invoked locally or via `GET http://127.0.0.1:4390/SKILL.md` / `GET http://127.0.0.1:4390/.well-known/agent-skills/vibemux/SKILL.md`):

1. **Run single-shot readiness diagnostics (`doctor --json`):**
   ```bash
   vibemux doctor --json
   # Inside a repository checkout (without global bin on PATH):
   pnpm cli doctor --json
   ```
   Flags: `--url <daemonUrl>` (default `http://127.0.0.1:4390`), `--data-dir ~/.vibemux`, `--home <dir>`, `--bluebox-url http://127.0.0.1:4290/health`, `--token <token>`.
   Returns structured JSON `{ "ok": true, "command": "doctor", "data": { ok, version, platform, daemonUrl, dataDir, summary: { ok, warn, fail, total }, node, daemon, adminToken, clis, ecosystem: { bluebox, nubstack }, skills, macosApp, checks, remediations } }` without ever printing or leaking secret token values.
2. **Start the persistent daemon if offline (default `:4390`, coexists with Bluebox `:4290` & Nubstack `:4180`):**
   ```bash
   vibemux daemon start --port 4390 --data-dir ~/.vibemux --json
   vibemux daemon health --json
   ```
3. **Zero-config loopback `~/.vibemux/admin.token` auto-discovery:**
   - When neither `--token` nor `VIBEMUX_TOKEN` is set **and** the resolved daemon URL is strictly loopback (`127.0.0.1`, `localhost`, `::1`, `[::1]`), the CLI safely reads `<dataDir>/admin.token` (default `~/.vibemux/admin.token`, mode `0o600`) **only** when `lstat` verifies it is a regular non-symlink file contained inside `dataDir`.
   - For non-loopback targets (LAN / Tailscale / remote), the CLI **never** reads `admin.token`; set `VIBEMUX_TOKEN` in the environment (or pass `--token` on `daemon` / `doctor`).
4. **Install this skill globally so future sessions know `vibemux` automatically:**
   ```bash
   vibemux skill setup --dry-run --json
   vibemux skill setup --targets claude,codex,agents --json
   ```
   Copies `skills/vibemux/SKILL.md` into `~/.claude/skills/vibemux/SKILL.md`, `~/.codex/skills/vibemux/SKILL.md`, and `~/.agents/skills/vibemux/SKILL.md` (refuses symlinks).
5. **Connect MCP (`stdio` or Streamable HTTP):**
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

1. **NEVER attempt to bypass `ActorHuman` on `vibemux_bridge_approve` or escalate Safety Postures.** The formally proved `AgentBridge` state machine (`alwaysHumanOnlyDecisions`, `alwaysPostureValid`, `alwaysParanoidTasksNeedApproval`, `stepAgentNeverChangesPosture`, `65/65` Dafny obligations) restricts task approval/rejection and safety posture changes (`paranoid | supervised | autonomous`) strictly to `ActorHuman`. MCP callers are authenticated as `ActorAgent` and are refused with `403 HUMAN_APPROVAL_REQUIRED` (no MCP tool exposes posture mutation). Under `paranoid`, ALL bridge tasks enter `pending_approval`; under `supervised` (default), `requiresApproval` is honored; under `autonomous` (explicitly enabled ONLY by `ActorHuman`), tasks to online capable nodes auto-queue. When a task enters `pending_approval`, pause and ask the human to approve it via `vibemux node approve <taskId>` or the macOS/iOS/Web Control Plane UI.
2. **NEVER bypass Bluebox's Safety Airgap.** When `bluebox` (`:4290`) is attached via MCP or accessed through `vibemux`'s `/api/voice/*` relay, strictly obey Bluebox's Human Airgap: Bluebox stays strictly loopback-only (`http://127.0.0.1`, `http://localhost`, `http://[::1]` only; non-loopback targets fail closed with `403 BLUEBOX_LOOPBACK_ONLY`), `/api/voice/*` ONLY proxies read-only Voice OS endpoints (`/health`, `/voices`, `/tts/bytes`, `/stt/transcribe`) and NEVER proxies `/call*`, `/allowlist*`, `/voices/clone`, `/oauth*`, or `/console`, and agents must never self-approve live outbound calls, OAuth/pairing consent, allowlist edits, or safety posture transitions.
3. **NEVER force-remove or push/prune dirty worktrees without an attic backup.** If `vibemux worktree prune <id>` returns HTTP `409 MACHINE_REJECTED`, **never** run `rm -rf` or `git worktree remove --force`. Run `vibemux worktree backup <id>` (which scans staged diffs for secrets and writes a verified git bundle + SHA-256 into `~/.vibemux/attic/*.bundle`) and retry `prune`. Only pass `--push <remote>` when the human explicitly asks to push.
4. **NEVER force-reset a shared worktree.** If `vibemux rollback <sessionId> <turn>` returns HTTP `409 WORKTREE_SHARED`, stop or isolate peer live sessions sharing that worktree before retrying.
5. **NEVER hardcode, log, print, or echo `VIBEMUX_TOKEN` or `~/.vibemux/admin.token`.** Never echo token contents in shell commands, chat messages, prompts, or URLs. SSE query-string `?token=` is blocked with `401 QUERY_TOKEN_FORBIDDEN`; `VIBEMUX_TOKEN` and `VIBEMUX_ADMIN_*` are automatically stripped from child PTYs.
6. **NEVER pass custom shell commands to worktree verification or bypass official CLI isolation.** `worktree verify` / `vibemux_worktrees(action="verify")` accepts preset targets only (`quick | check | ios | android | browser`; custom commands return `400 INVALID_VERIFY_TARGET`). Always use official CLI profile vars (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `AGY_ACCOUNT` / `AGY_CONFIG_DIR`) — never scrape cookies or proxy private LLM APIs.

---

## 1. Environment Variables & JSON Envelope

Every `--json` command emits `{ "ok": true, "command": "<name>", "data": ... }` on stdout, or `{ "ok": false, "command": "<name>", "error": "...", "data": ... }` with a non-zero exit code.

- `VIBEMUX_PORT` — daemon TCP port (default `4390`; coexists cleanly with `bluebox` `:4290` and `nubstack` `:4180`)
- `VIBEMUX_HOST` — daemon host (default `127.0.0.1`)
- `VIBEMUX_URL` — explicit daemon base URL override (also injected into every spawned PTY)
- `VIBEMUX_TOKEN` — Bearer token for non-loopback listeners (loopback auto-discovers `~/.vibemux/admin.token` when unset)
- `VIBEMUX_HOME` — persistent data directory (default `~/.vibemux`)
- `VIBEMUX_BLUEBOX_URL` — optional loopback-only `http:` Bluebox base URL override for `/api/voice/*` (defaults to attached `bluebox` HTTP MCP URL stripped of `/mcp`, or `http://127.0.0.1:4290`; non-loopback or non-`http:` URLs are refused with `403 BLUEBOX_LOOPBACK_ONLY`)
- `VIBEMUX_NODE_TOKEN_<NORMALIZED_ID>` — optional per-node Bearer token forwarded on outbound HTTP mesh dispatch (`POST ${endpoint}/api/ask`) for remote node `<nodeId>`
- `VIBEMUX_SESSION` / `VIBEMUX_PROJECT` (and `VIBEMUX_SESSION_ID` / `VIBEMUX_PROJECT_ID`) — automatically injected into every spawned PTY

---

## 2. Exact CLI Command & Flag Reference

*(Run as `vibemux <cmd>` when on `PATH`, or `pnpm cli <cmd>` / `node packages/cli/src/main.ts <cmd>` inside the repo.)*

### Diagnostics & Daemon Lifecycle
```bash
vibemux doctor [--url http://127.0.0.1:4390] [--data-dir ~/.vibemux] [--home <dir>] [--bluebox-url http://127.0.0.1:4290/health] [--token <tok>] --json
vibemux daemon start [--port 4390] [--host 127.0.0.1] [--data-dir ~/.vibemux] [--ui-dir apps/app/dist] [--token <tok>] --json
vibemux daemon status [--url <url>] --json
vibemux daemon health [--url <url>] --json
vibemux daemon stop [--data-dir ~/.vibemux] --json
vibemux service print [--systemd|--launchd] [--host 127.0.0.1] [--port 4390] --json
```

### Projects, Sessions, `run --wait`, `send`, `send-key`, `capture`, `wait` & `search`
Every project owns **one canonical un-archivable root session** plus zero or more persistent child sub-agent sessions (`SessionMux`, `27/27` Dafny obligations):

```bash
# Register or list projects (atomically creates the project's root session)
vibemux project add myapp /path/to/myapp --harness claude --branch develop --json
vibemux project ls --json

# List active (or --archived) sessions
vibemux ls [--project myapp] [--archived] --json

# Spawn a persistent child sub-agent with official CLI permission preset
# --harness: claude | codex | agy | opencode | shell | docker
# For OpenCode, --model-connection <connectionId> selects a saved host model connection.
# --permission-mode: supervised | auto-edits | full-access | plan
vibemux spawn --project myapp --harness codex --permission-mode auto-edits \
  --worktree /path/to/myapp/.worktrees/feat-auth [--parent <sid>] [--account <id>] [--branch <br>] [--docker-image <img>] [--no-pty] --json

# Spawn a one-shot command, wait over /api/events SSE, and capture scrubbed output in one call
vibemux run --project myapp --command "pnpm test" --wait --until done --timeout 120 --lines 200 --json

# Send a prompt (--mode: auto | queue | immediate | raw) or steer/cancel queued prompts
vibemux send <sessionId> "Implement token rotation tests" --mode auto --json
vibemux send <sessionId> "Add negative PKCE cases" --mode queue --json
vibemux send <sessionId> --steer <queueId> --json
vibemux send <sessionId> --cancel <queueId> --json
vibemux send <sessionId> "partial text" --no-submit --paste --json
vibemux send <sessionId> "q" --mode raw --json

# Upload an image/PDF/text attachment (<=12 MB) into a session for prompt context
vibemux attach <sessionId> /path/to/screenshot.png [--mime image/png] [--filename shot.png] --json

# Attach an interactive raw TTY (Ghostty, iTerm2, macOS/Linux/Windows terminal; Ctrl-] detaches cleanly)
vibemux attach-pty <sessionId> [--url http://127.0.0.1:4390] [--token <tok>]

# Send raw terminal control or navigation keys:
# Enter | Escape | Tab | C-c | C-d | C-z | Up | Down | Left | Right | Backspace | Space
vibemux send-key <sessionId> C-c --json
vibemux send-key <sessionId> Enter --json

# Block cleanly over /api/events SSE (never sleep-poll; exit code 124 = timeout)
vibemux wait <sessionId> --until idle,done,blocked --timeout 120 --json

# Capture secret-scrubbed output & search active + archived transcripts via SQLite FTS5
vibemux capture <sessionId> --lines 200 [--max-chars 65536] --json
vibemux search "token rotation" --limit 25 --json
```

### Pinned Repo-Agnostic `Vibe Coordinator` Master Session
Built-in singleton system session (`sessionId: "vibe-coordinator"`, rooted at `~/.vibemux`, never tied to one repo or pruned as a git worktree) with switchable brains (`auto | claude | codex`, persisted in `config.json` / `init.lua`), live control-plane context summary, `@<nodeId>:<harness>` fast-path routing, and 1-click discovered chat handoff (including read-only Antigravity IDE chats):

```bash
vibemux coordinator [status] --json
vibemux coordinator brain auto|claude|codex --json
vibemux coordinator ask "Summarize active repos, quotas, and pending approvals" [--mode steer|queue|raw] --json
```

### Real Local Chats Discovery, Antigravity Control, Live Tailing, 1-Click Resume & Handoff
Fast, bounded, secret-scrubbed read-only discovery across `~/.gemini/antigravity/brain`, `~/.claude/projects`, and `~/.codex/sessions` with real-time `chats.update` SSE notifications while clients are connected, loopback-only SSRF-guarded Antigravity conversation creation & updates (`POST /api/chats/antigravity/create`, `PATCH /api/chats/antigravity/:id`), 1-click live PTY resume for Claude (`claude --resume <id>`) / Codex (`codex resume <id>`), and 1-click handoff into `vibe-coordinator` for any source:

```bash
vibemux chats ls [--source all|antigravity|claude|codex] [--limit 30] --json
vibemux chats read <antigravity|claude|codex> <id> [--max-messages 120] --json
vibemux chats resume <claude|codex> <id> [--cwd /path/to/repo] [--permission-mode supervised] --json
vibemux chats handoff <antigravity|claude|codex> <id> [--prompt "Continue fixing tests"] --json
```

### Read-Only Nubstack `@vault` Memory & Safe Secret Pointers
Connects strictly read-only to `~/.nubstack/nubstack.db` (overrideable via `NUBSTACK_DB_PATH`, non-symlink verified). Queries ONLY `cred_id` and `label` on `secrets` — NEVER reads encrypted ciphertext columns — and returns secret-scrubbed snippets plus safe pointer tags for `nubstack` MCP `secret_handle`:

```bash
vibemux vault [status] --json
vibemux vault search "auth token" [--limit 12] [--include-secrets true|false] --json
```

### Live Dev-Server Preview URLs & Tailscale Preview Proxy
- `GET /api/sessions/:id/preview-urls` extracts up to 8 unique `http://`/`https://` URLs (newest first) from scrubbed PTY output, attaching `proxyPath: "/preview/<port>/"` for allowed loopback dev-server ports.
- `POST /api/preview/session` issues a 15-minute `vibemux_preview` cookie/token for `GET /preview/:port/*`, which proxies strictly to `http://127.0.0.1:<port>` (`1024..65535`) and blocks internal daemon ports (`4180`, `4290`, `4291`, `4292`, `4390`, plus vibemux's own port) with `403 PREVIEW_PORT_BLOCKED`.

### Hidden Git Turn Checkpoints, Per-Turn Diff & Isolated Rollback
Snapshots are saved to hidden refs `refs/vibemux/checkpoints/<sessionId>/<turn>` before prompts (`pre-prompt`) and on turn completion (`turn-complete`) without dirtying branches:

```bash
vibemux checkpoints <sessionId> --json
vibemux diff <sessionId> [--from 1] [--to 2] --json
vibemux rollback <sessionId> 1 --json   # Refuses with 409 WORKTREE_SHARED if shared
```

### Official CLI Accounts & Quota Failover
```bash
vibemux account add --id claude-work --provider claude --label "Work Max" \
  --profile-dir ~/.claude-work --cap-5h 100 --cap-weekly 500 --json
vibemux account ls --json
vibemux account policy --cross-provider true --json

vibemux quota status --json
vibemux quota usage claude-work --tokens 10 --window 5h --json
vibemux quota rate-limit claude-work --cooldown 1800 --window 5h --json
```

### Zero-Data-Loss Git Worktrees
```bash
vibemux worktree scan [--root /path/to/myapp] --json
vibemux worktree ls --json
vibemux worktree create --project myapp --branch feat/auth [--base develop] --json
vibemux worktree verify <worktreeId> --target quick --json   # quick | check | ios | android | browser
vibemux worktree merge <worktreeId> --json
vibemux worktree backup <worktreeId> [--push <remote>] --json
vibemux worktree prune <worktreeId> --json   # 409 MACHINE_REJECTED if dirty/unmerged without backup SHA
```

### Any-Agent-Through-Any-Agent Mesh, Approvals, Pairing, MCP & Skill
```bash
# Mesh nodes, multi-Mac peer pairing (stores peer token in node_secrets; never returned in snapshots), live health ping, read-only Pi/VPS/Mac bootstrap scripts, ~/.ssh/config discovery, interactive SSH PTYs & capability policies (deny-by-default 403 CAPABILITY_DENIED; --capabilities '*' resets unrestricted)
vibemux node add --id win-gpu --name "Windows GPU" --kind WindowsGpu \
  --endpoint https://win-gpu.tailnet.ts.net:4390 --capabilities claude,codex --json
vibemux node add --id vps-box --name "Linux VPS" --kind LinuxVps \
  --endpoint ssh://vps-box --capabilities shell,claude --json
vibemux node pair-peer "http://100.64.0.12:4390/#pair=<b64url>" [--id mac-studio] [--name "Mac Studio"] [--kind Mac] --json
vibemux node ping [nodeId] --json
vibemux node bootstrap pi-lab --kind RaspberryPi --json
vibemux node screen mac-studio vnc://mac-studio.tailnet.ts.net:5900 --json
vibemux node screen mac-studio clear --json
vibemux node policy win-gpu --online true --capabilities claude,codex --json
vibemux node ls --json
vibemux node ssh-hosts --json
vibemux node ssh vps-box [--project <id>] [--command "uname -a"] --json

# Cross-agent / cross-machine dispatch (also supports @<nodeId>:<harness> e.g. @macbook-pro:claude in session send)
vibemux ask "Audit auth middleware" --target codex --project myapp --json
vibemux ask "Run CUDA eval suite" --target win-gpu --harness codex --approval --idempotency-key eval-01 --json

# Human-only approval / rejection & Safety Postures (ActorHuman — never self-approved or escalated over MCP)
vibemux node approve <taskId> --json
vibemux node reject <taskId> --json
vibemux posture --json
vibemux posture paranoid|supervised|autonomous --json

# Declarative ~/.vibemux/init.lua, ~/.vibemux/config.json & ntfy/Webhook push notifications
vibemux config show --json
vibemux config set-webhook https://ntfy.sh/my-vibemux [--bearer <tok>] [--on-blocked true] [--on-approval true] [--on-done false] --json
vibemux config init-lua [--file /path/to/init.lua] [--force] --json

# Single-use 5-minute QR pairing (auto-detects Tailscale > physical LAN IPv4 > loopback)
# Works with both mobile Web PWA (#pair=) and native iOS 26 app (vibemux://pair)
vibemux pair [--base-url https://mac.tailnet.ts.net] --json

# MCP stdio server & external MCP server attachments
vibemux mcp serve --data-dir ~/.vibemux
vibemux mcp ls --json
vibemux mcp attach --kind bluebox --name bluebox --transport http --target "http://127.0.0.1:4290/mcp" --json
vibemux mcp attach --kind nubstack --name vault --transport stdio --target "nubstack mcp --data-dir ~/.nubstack --grant default --actor vibemux" --json
vibemux mcp attach --kind nubstack --name team-vault --transport http --target "http://127.0.0.1:4180/mcp" --json
vibemux mcp attach --kind smthrs --name smithers --transport stdio --target "smthrs mcp serve" --json

# Skill inspection & global installation
vibemux skill path --json
vibemux skill print
vibemux skill setup [--dry-run] [--targets claude,codex,agents] [--home <dir>] --json
```

### Local Bluebox Voice Relay (Loopback-Only TTS & STT)
Backed by `vibemux`'s authenticated `/api/voice/*` relay while keeping Bluebox strictly loopback-only and Airgap-protected (secret-scrubbed, ANSI/OSC-stripped, ≤400-char TTS cap, ≤12 MB STT audio cap):

```bash
vibemux voice status --json
vibemux voice voices --json
vibemux voice speak --text "All tests passed." [--voice af_heart] [--model paradee-8m|kokoro-82m] [--speed 1.0] [--out reply.wav] --json
vibemux voice transcribe --file audio.wav [--model phonon-2] [--language en] --json
```

---

## 3. Exact 13 MCP Tools (`vibemux mcp serve` & `POST /mcp`)

| Tool | Required Params | Optional Params | Notes |
| --- | --- | --- | --- |
| `vibemux_status` | *(none)* | — | Full control plane snapshot (projects, sessions, quotas, disk, nodes, tasks, MCP attachments). |
| `vibemux_ls` | *(none)* | `projectId`, `includeArchived` | Lists projects, sessions, and detected official harnesses. |
| `vibemux_spawn` | `projectId` | `harness` (`claude\|codex\|agy\|opencode\|shell\|docker`), `permissionMode` (`supervised\|auto-edits\|full-access\|plan`), `accountId`, `worktreePath`, `branch`, `dockerImage` | Spawns a child session under an existing project. |
| `vibemux_send` | `sessionId`, `text` | `submit`, `paste`, `mode` (`auto\|queue\|immediate`) | Sends input or `@mention` routed prompt as `ActorAgent`. |
| `vibemux_capture` | `sessionId` | `maxChars` (default `16384`) | Returns secret-scrubbed output and `OSC 7501` status. |
| `vibemux_ask` | `prompt` | `sessionId`, `projectId`, `target`, `waitMs` (`0..10000`), `requiresApproval` | Routes to a session, harness, or mesh node (remote nodes default `requiresApproval: true`). |
| `vibemux_search` | `query` | `limit` (default `25`) | SQLite FTS5 search over live & archived transcripts. |
| `vibemux_quota` | *(none)* | `action` (`status\|register\|usage\|rate_limit\|policy`), `accountId`, `provider`, `label`, `profileDir`, `cap5h`, `capWeekly`, `tokens`, `cooldownSeconds`, `window` (`5h\|weekly\|unknown`), `allowCrossProviderFailover` | Inspects/manages quota profiles, usage, cooldown failover, and cross-provider policy. |
| `vibemux_worktrees` | *(none)* | `action` (`list\|scan\|verify\|merge\|backup\|prune`), `worktreeId`, `target` (`quick\|check\|ios\|android\|browser`), `pushRemote` | Preset-only verify (custom `command` rejected `400`), safe backup, zero-data-loss prune (`409`). |
| `vibemux_bridge_dispatch` | `targetNodeId`, `prompt` | `targetHarness`, `sourceHarness`, `idempotencyKey`, `requiresApproval` | Dispatches cross-agent/cross-machine task as `ActorAgent` (remote targets default `requiresApproval: true`). |
| `vibemux_bridge_approve` | `taskId` | `decision` (`approve\|reject`) | **Formally refused for agents (`403 HUMAN_APPROVAL_REQUIRED`).** Only `ActorHuman` (CLI / macOS / iOS / Web UI) may approve or reject. |
| `vibemux_diff` | `sessionId` | `fromTurn`, `toTurn` | Per-turn or working-tree git numstat + secret-scrubbed unified diff. |
| `vibemux_rollback` | `sessionId`, `turn` | — | Rolls back an isolated worktree to a hidden checkpoint turn (`409 WORKTREE_SHARED` if shared). |

---

## 4. OSC 7501 Program Status Protocol

Never poll in a tight loop. Sessions parse the full Mitchell Hashimoto / Rex `OSC 7501` wire format (colon-separated `key=value`, Base64 UTF-8 `msg` up to 2048 B, plus compact semicolon/bare forms) and emit SSE changes on `GET /api/events`:

```text
ESC ] 7501 ; state=blocked:kind=permission:app=terraform:id=step1:progress=42:msg=QXBwbHkgMyB0byBhZGQsIDEgdG8gY2hhbmdlLCAwIHRvIGRlc3Ryb3k/ ESC \
```

| State | Wire Values | Rule |
| --- | --- | --- |
| `idle` | `idle`, `clear` | Ready for input |
| `working` | `working` (`progress=0..100`) | Actively executing |
| `blocked` | `blocked`, `error`, `failed` | **Non-empty `msg=` reason required** (formally verified) |
| `done` | `done`, `finished` | Command or sub-agent finished |

Feature query `\x1b]7501;?\x1b\\` (or BEL `\x07`) receives `\x1b]7501;ok\x1b\\` from the daemon PTY decoder. Use `vibemux wait <sessionId> --until idle,done,blocked --timeout 120 --json` instead of sleep-polling.

---

## 5. HTTP & Discovery Endpoints (Default `http://127.0.0.1:4390`)

- **Agent Skill Discovery:** `GET`/`HEAD` `/SKILL.md`, `/.well-known/agent-skills/vibemux/SKILL.md` (`text/markdown; charset=utf-8`, security headers, loopback-guarded when bound loopback)
- **MCP:** `POST /mcp` (Streamable HTTP JSON-RPC 2.0)
- **Health, State, Postures & Config:** `GET /api/health`, `GET /api/snapshot` (includes `posture` & `coordinator`), `GET /api/events` (SSE emitting `ready`, `change`, `chats.update`, `coordinator.update`), `GET /api/sessions`, `GET /api/search?q=...&limit=25`, `GET/PUT /api/posture` (human-only `paranoid|supervised|autonomous`), `GET/PUT /api/config` (`config.json` + safe declarative `init.lua` including `coordinator.brain`, `webhookBearer` redacted as `"***"`)
- **Pinned Vibe Coordinator Master Session:** `GET /api/coordinator`, `PUT /api/coordinator/brain` (`{ brain: "auto" | "claude" | "codex" }`, emits `coordinator.update` SSE), `POST /api/coordinator/send` (`{ text, mode?: "steer" | "queue" | "raw" }`)
- **Real Local Chats Discovery, Live Tailing, Resume & Handoff:** `GET /api/chats/discovered?limit=40&source=all|antigravity|claude|codex`, `GET /api/chats/discovered/:source/:id`, `POST /api/chats/discovered/:source/:id/resume`, `POST /api/chats/discovered/:source/:id/handoff`
- **Sessions & Attachments:** `POST /api/projects`, `POST /api/sessions`, `GET /api/sessions/:id/{capture,stream,checkpoints,diff,attachments}`, `POST /api/sessions/:id/attachments` (raw `image/png|image/jpeg|image/webp|image/gif|application/pdf|text/plain` ≤12 MB or JSON `{ filename?, mimeType, dataBase64 }` ≤16 MB), `GET /api/sessions/:id/attachments/:attachmentId` (`nosniff`, `private, no-store`), `POST /api/sessions/:id/{send,send-key,resize,archive,reopen,stop,rollback}` (`send` supports `mode: "raw"` direct VT100 stdin; `resize` clamps `20..400` × `5..200` and returns `{ ok, cols, rows }`), `POST /api/sessions/:id/queue/:queueId/steer`, `DELETE /api/sessions/:id/queue/:queueId`
- **Devices, Multi-Mac / Pi / VPS Fleet & Mesh Dispatch (with Bonjour `_vibemux._tcp` LAN discovery on non-loopback macOS listeners):** `GET /api/devices/ssh-hosts`, `POST /api/devices/ssh-session`, `POST /api/ask`, `GET /api/nodes`, `POST /api/nodes`, `POST /api/nodes/pair-peer` (redeems peer pairing URL, stores Bearer token in SQLite `node_secrets`, exposes only optional `hasToken: true`), `POST /api/nodes/ping` (concurrent bounded health & remote CLI probe updating node `online`/`lastSeenAt`), `GET /api/nodes/bootstrap-script?host=<alias>&kind=<LinuxVps|RaspberryPi|Mac>` (read-only systemd/launchd setup preview), `POST /api/nodes/:id/policy`, `POST /api/bridge/dispatch`, `POST /api/bridge/tasks/:id/{approve,reject}`
- **Quotas, Worktrees, Pairing & MCP Attachments:** `POST /api/accounts`, `POST /api/accounts/policy`, `POST /api/accounts/:id/{rate-limit,usage}`, `POST /api/worktrees`, `POST /api/worktrees/scan`, `POST /api/worktrees/:id/{verify,merge,backup,prune}`, `POST /api/pair/{create,redeem}`, `POST /api/mcp/attachments`
- **Bluebox Voice Relay (Authenticated, Loopback-Only Bluebox, Airgap-Protected):** `GET /api/voice/health` (`200` graceful degradation when offline; `403 BLUEBOX_LOOPBACK_ONLY` on non-loopback target), `GET /api/voice/voices`, `POST /api/voice/speak` (`audio/wav` + `X-Vibemux-Voice-{Engine,Id,Latency-Ms}`, or JSON via `?format=json` / `Accept: application/json`), `POST /api/voice/transcribe` (raw `audio/*` ≤12 MB or JSON `{ audioBase64, mimeType?, model?, language? }` ≤16 MB JSON / ≤12 MB decoded)
