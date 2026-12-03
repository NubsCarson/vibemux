# vibemux

**100% MIT open-source Agent Multiplexer & Swarm Control Plane** built on **[Vibestack v0.3.0](https://github.com/lalalune/vibestack)**, **VibeLang / Effect 4**, **Dafny 4.11**, **Quint**, **Bombadil**, and **Node 26 `node:sqlite` (WAL + FTS5)**.

`vibemux` orchestrates your real, official coding harnesses — **`claude`**, **`codex`**, **`agy`**, shell panes, and Docker swarm containers — inside persistent PTY sessions and isolated git worktrees with **zero custom agent harness bloat**, **zero TOS-breaking proxies**, and **zero `node-gyp` native addons**.

- **1-Root-Chat-Per-Project + Child Sub-Agents + Prompt Queueing:** Strictly verified session tree with full Mitchell Hashimoto / Rex `OSC 7501` Program Status Protocol support (colon-separated `key=value`, Base64 `msg`, `OSC 7501 ; ?` → `ok` feature query reply), `$VIBEMUX_SESSION` / `$VIBEMUX_PROJECT` / `$VIBEMUX_URL` PTY env injection (`VIBEMUX_TOKEN` / `VIBEMUX_ADMIN_*` automatically stripped), official CLI `--permission-mode` presets (`supervised | auto-edits | full-access | plan`), mid-run FIFO prompt queueing/steering, persistent SQLite WAL transcripts, and instant FTS5 search across active and archived chats.
- **Hidden Git Turn Checkpoints, Per-Turn Diff & Isolated Rollback:** Captures hidden `refs/vibemux/checkpoints/<sessionId>/<turn>` snapshots before prompts and on turn completion, serves secret-scrubbed per-turn unified diffs (`vibemux diff` / `vibemux_diff`), and rolls back isolated worktrees (`vibemux rollback` / `vibemux_rollback`) with a `409 WORKTREE_SHARED` guard whenever another live session shares the worktree.
- **Official CLI Isolation + Seamless Same-Worktree Failover:** Uses official CLI profile directories (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `AGY_ACCOUNT` / `AGY_CONFIG_DIR`) with rolling 5-hour & weekly quota tracking — never scraping session cookies or proxying private APIs. On rate limit, `vibemux` writes a `0o600` secret-scrubbed handoff checkpoint and fails over to the next ready account in the **same worktree** without losing state.
- **Any Agent Through Any Agent + 3 Dafny-Proved Safety Postures + Multi-Mac / Raspberry Pi / Linux VPS Fleet:** Dispatch prompts across local harnesses (`@claude`, `@codex`, `@agy`), exact multi-device pairs (`@macbook-pro:claude`, `@mac-studio:codex`, `@vps-box:shell`), and remote mesh nodes (`@mac-mini`, `@win-gpu`, `@linux-vps`, `@raspberry-pi`, `@docker-swarm`, or `~/.ssh/config` `ssh://<alias>` boxes) via **13 MCP tools** (`stdio` + Streamable HTTP `POST /mcp`), scriptable JSON CLI (`--json`), or [`skills/vibemux/SKILL.md`](skills/vibemux/SKILL.md) (also served live at `GET /SKILL.md` and `GET /.well-known/agent-skills/vibemux/SKILL.md`) — with idempotency keys, deny-by-default capability allowlists (`403 CAPABILITY_DENIED`), **3 human-only Safety Postures (`paranoid | supervised | autonomous`)** (`GET/PUT /api/posture`, `vibemux posture`, never escalatable by MCP agents), human-only approval gates (`ActorHuman`), 1-click peer pairing (`POST /api/nodes/pair-peer`, `vibemux node pair-peer`, storing peer Bearer tokens safely in SQLite `node_secrets` and never exposing them in snapshots), concurrent live latency & remote CLI ping (`POST /api/nodes/ping`, `vibemux node ping`), read-only systemd/launchd setup previews (`GET /api/nodes/bootstrap-script`, `vibemux node bootstrap`, `vibemux service print`), live outbound SSH & authenticated HTTP `/api/ask` execution, Bonjour `_vibemux._tcp` LAN discovery, and append-only audit logs.
- **Interactive VT100 Terminals, `attach-pty`, Composer Attachments & Rex-Style `init.lua` + `ntfy`/Webhook Push:** Direct raw VT100 PTY input (`POST /api/sessions/:id/send` with `mode: "raw"`), live interactive TTY attachment (`vibemux attach-pty <sessionId>` with raw TTY forwarding, `SIGWINCH`/resize sync, and `Ctrl-]` detach for Ghostty, iTerm2, macOS Terminal, Linux, and Windows), clamped PTY resize (`POST /api/sessions/:id/resize` → `{ ok, cols, rows }`), authenticated image/file composer attachments (`POST/GET /api/sessions/:id/attachments`, `vibemux attach`, strict MIME/size/traversal/`O_NOFOLLOW` guards), safe declarative `~/.vibemux/init.lua` + `~/.vibemux/config.json` configuration (`GET/PUT /api/config`, `vibemux config`), and closed-app `ntfy`/webhook push notifications on `osc.blocked`, `bridge.pending`, and `session.done` (5s timeout, secret-scrubbed, Bearer redacted on `GET`).
- **Pinned Repo-Agnostic `Vibe Coordinator` Omni-Chat:** Built-in singleton master session (`vibe-coordinator`, rooted at `~/.vibemux` — never tied to one git repo or pruned as a repo worktree) with switchable brains (`auto | claude | codex`, persisted in `config.json` + declarative `init.lua`), live control-plane context summary, `@<nodeId>:<harness>` fast-path routing, and 1-click discovered chat handoff (`POST /api/chats/discovered/:source/:id/handoff`) so you can continue any Antigravity, Claude Code, or Codex chat inside the Coordinator (`GET /api/coordinator`, `PUT /api/coordinator/brain`, `POST /api/coordinator/send`, `vibemux coordinator`).
- **Real Local Chats Discovery, Live Tailing, Antigravity Local Control & 1-Click Resume:** Fast, bounded, secret-scrubbed read-only discovery across real local **Antigravity** (`~/.gemini/antigravity/brain`), **Claude Code** (`~/.claude/projects`), and **Codex** (`~/.codex/sessions`) transcripts (`GET /api/chats/discovered`, `vibemux chats ls/read/resume/handoff`), live `chats.update` SSE watching whenever >=1 client is connected (zero `fs.watch` FD leaks), loopback-only SSRF-guarded Antigravity conversation creation & annotation updates (`POST /api/chats/antigravity/create`, `PATCH /api/chats/antigravity/:id`), and 1-click live PTY resume for Claude (`claude --resume <id>`) and Codex (`codex resume <id>`).
- **Read-Only Nubstack `@vault`, Remote Screen / VNC & Tailscale Live Preview Proxy:** Strictly read-only `~/.nubstack/nubstack.db` FTS5 search & encrypted secret pointer labels (`GET /api/vault/status`, `GET /api/vault/search`, `vibemux vault` — never reads encrypted secret columns), per-node screen/VNC URLs (`PUT /api/nodes/:id/screen`, `vibemux node screen <nodeId> <vncUrl|clear>` with strict `vnc://` / `http(s)://` allowlist), live dev-server preview URL detection (`GET /api/sessions/:id/preview-urls`), and an authenticated Tailscale preview proxy (`POST /api/preview/session` + `GET /preview/:port/*`, explicitly blocking internal daemon ports `4180`, `4290`, `4291`, `4292`, `4390`, and the daemon's own port).
- **Zero-Data-Loss Git Worktree Lifecycle & 1-Scan Mobile Pairing:** Discovers managed and rogue (`.claude`/`.codex`/`.agy`) worktrees, enforces disk-space floors and active caps, runs preset-only verification (`quick | check | ios | android | browser`) + test-gated merges to `develop`, writes secret-scanned attic bundles (`~/.vibemux/attic/*.bundle`), and **formally refuses (`409 MACHINE_REJECTED`) to prune any dirty or unmerged worktree without a verified backup SHA**. Pair iOS or mobile browsers in one scan (`pnpm cli pair` or `⌘P` in `Vibemux.app`) with auto-detected Tailscale/LAN URLs and single-use `#pair=` / `vibemux://pair` grants.
- **Native macOS 26 Tahoe & iOS 26 Liquid Glass Apps + Frosted Web Studio Fallback:** Real native Swift 6 / SwiftUI apps in [`apps/apple/`](apps/apple/) (`VibemuxMac` & `VibemuxIOS`, sharing `VibemuxKit` over HTTP + Bearer SSE) plus a frosted-glass responsive Web Studio & Mobile PWA fallback in [`apps/app/`](apps/app/).

---

## Native macOS 26 Tahoe & iOS 26 Liquid Glass Apps (`apps/apple/`)

Requires **Xcode / Swift 6+** on macOS. [`apps/apple/Vibemux.xcodeproj`](apps/apple/Vibemux.xcodeproj) ships both native targets (`VibemuxMac` for macOS 26 Tahoe and `VibemuxIOS` for iOS 26 Companion, with graceful `.ultraThinMaterial` fallback on macOS 15 / iOS 18):

- **macOS (`VibemuxMac`):** Native `NavigationSplitView` sidebar vibrancy, unified Liquid Glass toolbar with **`Clean | Raw`** output switcher (`⌥⌘R`), floating Liquid Glass composer capsule, `⌘D` Diff & Checkpoints inspector, `⌘K` Command Palette with FTS5 transcript search, `⌘N` New Project, `⌘T` Spawn Sub-Agent, `⌘P` Pair Mobile QR, `⌘1`–`⌘9` session switching, and automatic loopback `~/.vibemux/admin.token` discovery on `127.0.0.1:4390`.
- **iOS (`VibemuxIOS`):** Native iOS 26 Liquid Glass `TabView` (`Sessions`, `Approvals`, `Quotas`), haptic human approval/rejection, `AVFoundation` QR scanner, and deep-link pairing via `vibemux://pair?...` and `#pair=`.

```bash
# Optional: build libghostty GhosttyKit.xcframework for GPU-accelerated VT100 rendering inside Vibemux.app
./apps/apple/scripts/build-ghosttykit.sh

# Build & ad-hoc sign the native macOS 26 Tahoe app bundle (apps/apple/build/Vibemux.app)
./apps/apple/scripts/build-app.sh release
open apps/apple/build/Vibemux.app

# Build the native iOS 26 companion app for iOS Simulator via Vibemux.xcodeproj
xcodebuild -project apps/apple/Vibemux.xcodeproj -scheme VibemuxIOS \
  -destination 'generic/platform=iOS Simulator' build

# Run Swift 6 unit tests (VibemuxKit)
(cd apps/apple && swift test)
```

*(Prefer a browser or Linux/Windows host? Open the frosted-glass Web Studio fallback served directly at `http://127.0.0.1:4390` — see [`apps/app/README.md`](apps/app/README.md).)*

---

## Code reviews and model connections

In **Automations**, choose a project and a diff, then select **Review with Claude + Codex**. The Mac invokes both local CLI reviewers through Smithers Fusions and saves their answers, the synthesis, and the run ID. Opening an existing result reads that run. The connection indicators reflect the CLI accounts on the host. Use `claude auth login` or `codex login` in the host’s Terminal if the corresponding CLI reports signed out.

In **Settings → Model Connections**, provide the OpenAI-compatible base URL and exact model ID. For a model server on another device, enter an address reachable from the Mac. **Test** checks whether the server lists that model. Choose **OpenCode CLI** and the saved connection when creating a project or spawning a child session. A child session can inherit the project’s connection.

An API key is optional. On macOS, keyed connections store the key in Keychain and expose only its presence to clients. Add a key on the host Mac or through an HTTPS connection to the daemon. A keyless local model can use HTTP on the LAN. Keyed upstream connections use HTTPS or literal loopback HTTP on the host.

## Formally Verified Core (`169 / 169` Core + Nav Dafny 4.11 Obligations Proved)

Every critical invariant in `vibemux` is specified in Quint (`spec/`), simulation-tested, replay-verified, explored by Bombadil, and **mathematically proved in Dafny 4.11** (`0` sorry, `0` unproved):

| Model | Module | Spec & Proof | Proved Obligations | Key Verified Invariants |
| --- | --- | --- | :---: | --- |
| **QuotaRouter** | `core__quota` | [`spec/core/quota.md`](spec/core/quota.md) / [`.proof.dfy`](spec/core/quota.proof.dfy) | **50 / 50** | Active account is always registered & within 5h/weekly caps; cooldowns & weekly resets stay well-formed; strict cross-provider failover policy; clock & failover count never decrease. |
| **AgentBridge** | `core__bridge` | [`spec/core/bridge.md`](spec/core/bridge.md) / [`.proof.dfy`](spec/core/bridge.proof.dfy) | **65 / 65** | Unique task IDs & idempotency keys; **human-only approval/rejection & 3 Safety Postures (`PostureParanoid \| PostureSupervised \| PostureAutonomous`)** formally block agent self-approval or posture escalation (`ActorAgent`); append-only audit ledger. |
| **SessionMux** | `core__session` | [`spec/core/session.md`](spec/core/session.md) / [`.proof.dfy`](spec/core/session.proof.dfy) | **27 / 27** | Every project owns one un-archivable root session; child IDs never collide with roots; `OSC 7501` `blocked` requires a non-empty reason; registered projects are never lost. |
| **WorktreeLifecycle** | `core__worktree` | [`spec/core/worktree.md`](spec/core/worktree.md) / [`.proof.dfy`](spec/core/worktree.proof.dfy) | **23 / 23** | Disk floor & active cap enforced on create; edits invalidate verification & stale backups; **zero-data-loss prune invariant** refuses pruning dirty/unmerged worktrees without a verified backup SHA. |
| **UiNav** | `app` | [`spec/app/index.md`](spec/app/index.md) | **4 / 4** | Control Plane navigation (`Workspace`, `Quotas`, `Worktrees`, `Mesh`) stays valid and preserves active project state across desktop and mobile views. |
| **Total** | | | **169 / 169** | **0 sorry · 0 unproved** |

---

## Quickstart

Requires **Node 26+**, **pnpm 10+**, **Python 3** (zero-`node-gyp` PTY wrapper), **Git**, and **Dafny 4.11** for formal proof checks (`pnpm doctor --install-dafny`).

```bash
pnpm install
pnpm gen
pnpm build

# Verify local environment, daemon health, CLIs, skills & sibling ecosystem services
pnpm cli doctor --json

# Start the persistent control plane daemon (HTTP API + SSE + Streamable HTTP MCP + Web Studio)
pnpm cli daemon start --port 4390
```

`vibemux` listens on **`http://127.0.0.1:4390`** by default so it coexists cleanly with **Bluebox** (`:4290`) and **Nubstack** (`:4180`). When running on loopback with `~/.vibemux/admin.token` (`0o600`), the CLI auto-discovers the token safely (non-symlink regular file contained inside `dataDir`; never read or sent to non-loopback hosts).

### Development, Verification & Proofs

```bash
pnpm dev                     # Live dev mode (Web Studio + Vibestack Studio)
pnpm build                   # Build all workspace packages & apps/app/dist
pnpm pack:npm                # Build & pack clean npm tarballs into .cache/npm-pack/
pnpm check                   # Full formal verification (Quint + Dafny proofs + Effect + Bombadil)
pnpm verify                  # Complete CI gate (build, typecheck, unit, Chromium browser, workerd deploy, check, lint)
pnpm quick                   # Fast local sweep (typecheck, unit tests, zero-warning ESLint & Stylelint)
pnpm test:deploy             # Offline Cloudflare workerd deployment verification
```

---

## Scriptable JSON CLI (`--json`)

Run via `pnpm cli <command> --json` inside the repo (or `vibemux <command> --json` when linked on `PATH`). Every command emits structured `{ "ok": true, "command": "...", "data": ... }` on stdout (or `{ "ok": false, "command": "...", "error": "...", "data": ... }` with non-zero exit code) and honors `VIBEMUX_PORT`, `VIBEMUX_HOST`, `VIBEMUX_URL`, `VIBEMUX_TOKEN`, and `VIBEMUX_HOME`.

| Command | Usage & Key Flags | Purpose |
| --- | --- | --- |
| `doctor` | `doctor [--url <url>] [--data-dir <dir>] [--home <dir>] [--bluebox-url <url>] [--token <tok>]` | Single-shot readiness check: Node ≥26, daemon `:4390`, `admin.token` (`0600`), CLIs (`claude`, `codex`, `git`, `python3`), Bluebox `:4290`, Nubstack `~/.nubstack`, installed `SKILL.md`, macOS app. |
| `daemon` | `daemon <start\|stop\|status\|health> [--port 4390] [--host 127.0.0.1] [--data-dir ~/.vibemux] [--ui-dir <dir>] [--token <tok>] [--url <url>]` | Start, stop, or inspect the persistent `vibemuxd` control plane daemon. |
| `service` | `service print [--systemd\|--launchd] [--host 127.0.0.1] [--port 4390]` | Print a clean systemd user unit (`vibemux.service`) or macOS LaunchAgent plist (`dev.vibemux.daemon.plist`) for persistent daemon startup. |
| `coordinator` | `coordinator [status \| brain <auto\|claude\|codex> \| ask <prompt...> [--mode steer\|queue\|raw]]` | Inspect, switch brains for, or prompt the pinned repo-agnostic Vibe Coordinator master session. |
| `project` | `project <add <name> <rootPath> [--harness claude\|codex\|agy\|shell] [--branch develop] [--auto-merge] [--id <id>] \| ls>` | Register (atomically creating 1 root session) or list projects. |
| `chats` | `chats <ls [--source all\|antigravity\|claude\|codex] [--limit 30] \| read <source> <id> [--max-messages 120] \| resume <claude\|codex> <id> [--cwd <path>] [--permission-mode <mode>] \| handoff <source> <id> [--prompt <text>]>` | Discover, inspect (secret-scrubbed), 1-click resume, or hand off real local Antigravity, Claude Code, and Codex chats into Vibe Coordinator. |
| `ls` | `ls [--project <id>] [--archived]` | List sessions with status, `OSC 7501` state, harness, account, branch, and PID. |
| `spawn` | `spawn --project <id> [--parent <sid>] [--harness claude\|codex\|agy\|shell\|docker] [--permission-mode supervised\|auto-edits\|full-access\|plan] [--account <id>] [--worktree <path>] [--branch <br>] [--command <cmd>] [--docker-image <img>] [--no-pty]` | Spawn a persistent child sub-agent, shell, or Docker session under a project. |
| `run` | `run --project <id> --command <cmd> [--harness shell] [--wait] [--until done\|idle\|blocked] [--timeout 60] [--lines 200]` | Spawn a command session and optionally block over SSE until completion and return scrubbed output. |
| `send` | `send <sessionId> <prompt...> [--mode auto\|queue\|immediate\|raw] [--steer <qid>] [--cancel <qid>] [--no-submit] [--paste] [--from <agent>]` | Send input, raw VT100 PTY bytes (`--mode raw`), queue/steer/cancel mid-run prompts, or route `@claude`/`@codex`/`@agy`/`@<node>`/`@<node>:<harness>` mentions. |
| `attach` | `attach <sessionId> <filePath> [--mime <mimeType>] [--filename <name>]` | Upload an image (`png`, `jpeg`, `webp`, `gif`), PDF, or text file (≤12 MB) into a session for prompt context. |
| `attach-pty` | `attach-pty <sessionId> [--url <url>] [--token <tok>]` | Attach an interactive raw TTY (Ghostty, iTerm2, macOS/Linux/Windows terminal) to a live PTY stream with `SIGWINCH` resize sync and `Ctrl-]` detach. |
| `send-key` | `send-key <sessionId> <key>` | Send raw terminal keys (`Enter`, `Escape`, `Tab`, `C-c`, `C-d`, `C-z`, `Up`, `Down`, `Left`, `Right`, `Backspace`, `Space`). |
| `capture` | `capture <sessionId> [--lines 200] [--max-chars 65536]` | Capture secret-scrubbed terminal output and current `OSC 7501` status. |
| `checkpoints` | `checkpoints <sessionId>` | List hidden git turn checkpoints (`refs/vibemux/checkpoints/<sessionId>/<turn>`). |
| `diff` | `diff <sessionId> [--from <turn>] [--to <turn>]` | Show per-turn or working-tree numstat + secret-scrubbed unified git diff. |
| `rollback` | `rollback <sessionId> <turn>` | Roll back an isolated worktree to a checkpoint turn (`409 WORKTREE_SHARED` if shared). |
| `wait` | `wait <sessionId> [--until idle,done,blocked] [--timeout 60]` | Block event-driven over `/api/events` SSE until target state (exit `124` on timeout). |
| `ask` | `ask <prompt...> [--target claude\|codex\|agy\|<node>] [--project <id>] [--session <id>] [--harness <h>] [--from <agent>] [--approval] [--idempotency-key <k>]` | One-shot Any-Agent-Through-Any-Agent dispatch to a session, harness, or mesh node. |
| `search` | `search <query...> [--limit 25]` | Search active and archived session transcripts via SQLite FTS5. |
| `account` | `account <add --id <id> --provider claude\|codex\|agy [--label <l>] [--profile-dir <dir>] [--cap-5h 100] [--cap-weekly 500] \| ls \| policy --cross-provider true\|false>` | Register isolated official CLI accounts and configure cross-provider failover. |
| `quota` | `quota [status \| rate-limit <accountId> [--cooldown 1800] [--window 5h\|weekly] \| usage <accountId> [--tokens 1] [--window 5h\|weekly]]` | Inspect rolling 5h/weekly quota state, record usage, or trigger cooldown failover. |
| `worktree` | `worktree <scan [--root <path>] \| ls \| create --project <id> --branch <br> [--base <br>] \| verify <id> [--target quick\|check\|ios\|android\|browser] \| merge <id> \| backup <id> [--push <remote>] \| prune <id>>` | Full zero-data-loss git worktree lifecycle with attic bundle backup and `409` prune protection. |
| `node` | `node <add --id <id> --name <name> [--kind Mac\|WindowsGpu\|LinuxVps\|RaspberryPi\|DockerSwarm] [--endpoint <url\|ssh://alias>] [--capabilities <csv>] \| pair-peer <pairingUrl> [--id <id>] [--name <label>] [--kind <kind>] \| ping [nodeId] \| bootstrap <host> [--kind LinuxVps\|RaspberryPi\|Mac] \| screen <nodeId> <vncUrl\|clear> \| policy <nodeId> [--online true\|false] [--capabilities <csv\|*>] \| ls \| ssh-hosts \| ssh <host> [--project <id>] [--command <cmd>] \| approve <taskId> \| reject <taskId>>` | Register/pair peer Macs, probe live fleet latency & remote CLIs, configure per-node VNC/noVNC screen URLs, preview read-only Pi/VPS/Mac setup scripts, discover `~/.ssh/config` hosts, open live SSH PTYs, enforce capability allowlists, and approve/reject human-gated tasks. |
| `vault` | `vault [status \| search <query...> [--limit 12] [--include-secrets true\|false]]` | Inspect read-only `~/.nubstack/nubstack.db` status and search FTS5 vault items + safe encrypted secret pointer labels (`cred_id` + `label` only). |
| `pair` | `pair [--base-url <url>] [--url <daemonUrl>]` | Generate a single-use 5-minute QR & `#pair=` link (auto-detects Tailscale > LAN > loopback). |
| `posture` | `posture [paranoid\|supervised\|autonomous]` | Inspect or set the human-only Dafny-verified bridge safety posture (`GET/PUT /api/posture`). |
| `config` | `config <show \| set-webhook <url> [--bearer <tok>] [--on-blocked true\|false] [--on-approval true\|false] [--on-done true\|false] [--clear] \| init-lua [--file <path>] [--force]>` | Inspect or update `~/.vibemux/config.json`, declarative `~/.vibemux/init.lua`, and `ntfy`/webhook push notifications. |
| `mcp` | `mcp <serve [--data-dir ~/.vibemux] \| attach --kind nubstack\|smthrs\|bluebox\|custom --name <name> --transport stdio\|http --target <cmdOrUrl> \| ls>` | Run the local stdio MCP server or attach external ecosystem MCP servers. |
| `voice` | `voice <status \| voices \| speak --text "..." [--voice af_heart] [--model paradee-8m\|kokoro-82m] [--speed 1.0] [--out file.wav] \| transcribe --file audio.wav [--model phonon-2] [--language en]>` | Inspect the loopback-only Bluebox voice relay, list voices, synthesize secret-scrubbed WAV speech (≤400 chars), or transcribe audio (≤12 MB). |
| `skill` | `skill <path \| print \| setup [--dry-run] [--targets claude,codex,agents] [--home <dir>]>` | Locate, print, or install `skills/vibemux/SKILL.md` into global agent skill folders. |
| `status` | `status [--package <name\|path>]` | Inspect monorepo workspace packages, specs, and generated artifacts. |
| `device` | `device [--app apps/app] [--port <n>] [--host <ipv4>]` | Serve the web studio on local Wi-Fi with hot reload and a scannable phone QR code. |
| `deploy` | `deploy [--stage <name>] [--dry-run] [--verify] [--destroy] [--url <url>]` | Plan, deploy, verify, or destroy Cloudflare Workers Static Assets via Alchemy. |

---

## MCP Server (13 Tools · `stdio` & Streamable HTTP)

Works with **Claude Code, Codex, Antigravity, OpenClaw, Hermes, ElizaOS v4**, and any MCP client.

### Local `stdio` MCP (`mcp_config.json`)

```json
{
  "mcpServers": {
    "vibemux": {
      "command": "node",
      "args": ["/path/to/vibemux/packages/cli/src/main.ts", "mcp", "serve", "--data-dir", "/Users/you/.vibemux"]
    }
  }
}
```

### Streamable HTTP MCP & Zero-Touch Skill Discovery

- **Streamable HTTP MCP:** `POST http://127.0.0.1:4390/mcp` (stateless JSON-RPC 2.0; returns `405` on non-POST; non-loopback requires `Authorization: Bearer $VIBEMUX_TOKEN` or a paired `vbm_*` token).
- **Agent Skill HTTP Discovery:** `GET http://127.0.0.1:4390/SKILL.md` and `GET http://127.0.0.1:4390/.well-known/agent-skills/vibemux/SKILL.md`.

### Complete 13-Tool MCP Reference

| Tool | Required Args | Optional Args | Behavior |
| --- | --- | --- | --- |
| `vibemux_status` | *(none)* | — | Full control plane snapshot: projects, sessions, quotas, disk budget, mesh nodes, pending tasks, MCP attachments. |
| `vibemux_ls` | *(none)* | `projectId`, `includeArchived` | List projects, active/archived sessions, and detected official CLI harnesses. |
| `vibemux_spawn` | `projectId` | `harness`, `permissionMode`, `accountId`, `worktreePath`, `branch`, `dockerImage` | Spawn a persistent child agent, shell, or Docker session under an existing project. |
| `vibemux_send` | `sessionId`, `text` | `submit`, `paste`, `mode` (`auto \| queue \| immediate`) | Send input or an `@claude`/`@codex`/`@agy`/`@node` routed prompt to a session (authenticated as `ActorAgent`). |
| `vibemux_capture` | `sessionId` | `maxChars` (default `16384`) | Return secret-scrubbed terminal output and latest `OSC 7501` status. |
| `vibemux_ask` | `prompt` | `sessionId`, `projectId`, `target`, `waitMs` (`0..10000`), `requiresApproval` | Route a prompt to a session, harness, or mesh node (remote nodes default `requiresApproval: true` for agents). |
| `vibemux_search` | `query` | `limit` (default `25`) | Full-text search across active and archived session transcripts via SQLite FTS5. |
| `vibemux_quota` | *(none)* | `action` (`status \| register \| usage \| rate_limit \| policy`), `accountId`, `provider`, `label`, `profileDir`, `cap5h`, `capWeekly`, `tokens`, `cooldownSeconds`, `window` (`5h \| weekly \| unknown`), `allowCrossProviderFailover` | Inspect/register quota profiles, record usage, trigger rate-limit cooldown failover, or toggle cross-provider failover. |
| `vibemux_worktrees` | *(none)* | `action` (`list \| scan \| verify \| merge \| backup \| prune`), `worktreeId`, `target` (`quick \| check \| ios \| android \| browser`), `pushRemote` | Manage git worktrees with preset-only verification (custom shell commands rejected `400`) and zero-data-loss prune protection (`409`). |
| `vibemux_bridge_dispatch` | `targetNodeId`, `prompt` | `targetHarness`, `sourceHarness`, `idempotencyKey`, `requiresApproval` | Dispatch a cross-agent/cross-machine task with idempotency and capability allowlist checks (remote targets default `requiresApproval: true`). |
| `vibemux_bridge_approve` | `taskId` | `decision` (`approve \| reject`) | **Human-only gate (`ActorHuman`):** MCP agent callers (`ActorAgent`) are formally refused with `403 HUMAN_APPROVAL_REQUIRED`; humans approve via CLI (`vibemux node approve`) or macOS/iOS/Web UI. |
| `vibemux_diff` | `sessionId` | `fromTurn`, `toTurn` | Return per-turn or working-tree git numstat and secret-scrubbed unified diff. |
| `vibemux_rollback` | `sessionId`, `turn` | — | Roll back an isolated worktree to a hidden git checkpoint turn (`409 WORKTREE_SHARED` if another live session shares it). |

---

## Ecosystem Integration: Bluebox, Nubstack & Smithers

`vibemux` is built to sit side-by-side on localhost with zero port conflicts:

| Service | Default Port | Role | Attach Command |
| --- | :---: | --- | --- |
| **vibemux** | **`:4390`** | Agent Multiplexer & Swarm Control Plane | `pnpm cli daemon start --port 4390` |
| **Bluebox** | **`:4290`** | Local-first Voice OS & Agent Phone (Human Airgap) | `pnpm cli mcp attach --kind bluebox --name bluebox --transport http --target "http://127.0.0.1:4290/mcp" --json` |
| **Nubstack** | **`:4180`** (or stdio) | Personal & Team Knowledge Vault MCP (`~/.nubstack`) | `pnpm cli mcp attach --kind nubstack --name vault --transport stdio --target "nubstack mcp --data-dir ~/.nubstack --grant default --actor vibemux" --json` |
| **Smithers (`smthrs`)** | stdio / HTTP | Durable Workflow Engine MCP | `pnpm cli mcp attach --kind smthrs --name smithers --transport stdio --target "smthrs mcp serve" --json` |

For Streamable HTTP Nubstack or stdio Bluebox:

```bash
pnpm cli mcp attach --kind nubstack --name team-vault --transport http --target "http://127.0.0.1:4180/mcp" --json
pnpm cli mcp attach --kind bluebox --name bluebox-stdio --transport stdio --target "bluebox mcp --stdio --data-dir ~/.bluebox" --json
```

### Hardened Loopback-Only Bluebox Voice Relay (`/api/voice/*`)

`vibemux` mounts 4 authenticated voice routes on `:4390` behind its existing Bearer / loopback auth check so paired iOS `Vibemux.app`, local macOS `Vibemux.app`, Web Studio, and the CLI can use local neural TTS & STT while **Bluebox (`:4290`) stays strictly loopback-only and Airgap-protected**:

- **Hard SSRF & Airgap Guard:** Resolves Bluebox from `options.blueboxUrl` → `VIBEMUX_BLUEBOX_URL` → attached `bluebox` HTTP MCP URL (stripped of `/mcp`) → `http://127.0.0.1:4290`. Strictly refuses any non-loopback host or non-`http:` URL (`127.0.0.1`, `localhost`, `[::1]` over `http:` ONLY; returns `403 BLUEBOX_LOOPBACK_ONLY`). Only proxies read-only Voice OS endpoints (`/health`, `/voices`, `/tts/bytes`, `/stt/transcribe`) — **never** `/call*`, `/allowlist*`, `/voices/clone`, `/oauth*`, or `/console`.
- **`GET /api/voice/health`** — Returns `200` JSON readiness (`available`, `blueboxUrl`, `defaultTtsModel`, `defaultSttModel`, `defaultVoiceId`, `ttsModels`, `sttModels`, `voices`, and optional `error` when offline so UI degrades gracefully).
- **`GET /api/voice/voices`** — Returns `200` JSON `{ ok, voices, available, blueboxUrl }`.
- **`POST /api/voice/speak`** — Accepts JSON `{ text, voiceId?, modelId?, speed? }`, scrubs secrets, strips ANSI/OSC escapes and code fences, enforces the ≤400-character spoken cap (default 380), and returns `200` `audio/wav` with `X-Vibemux-Voice-Engine`, `X-Vibemux-Voice-Id`, `X-Vibemux-Voice-Latency-Ms`, and `Cache-Control: no-store` (or JSON `{ ok, audioBase64, mimeType, engine, voiceId, latencyMs, text }` when `?format=json` or `Accept: application/json`).
- **`POST /api/voice/transcribe`** — Accepts raw `audio/*` binary bytes (≤12 MB; optional `?model=&language=`) or JSON `{ audioBase64, mimeType?, model?, language? }` (≤16 MB JSON body, ≤12 MB decoded audio) and returns `200` JSON `{ ok, text, duration, language, engine, latencyMs, isFinal }` with secret-scrubbed text.

```bash
pnpm cli voice status --json
pnpm cli voice voices --json
pnpm cli voice speak --text "All tests passed." --voice af_heart --model paradee-8m --out reply.wav --json
pnpm cli voice transcribe --file reply.wav --model phonon-2 --json
```

---

## Mobile Pairing & Hardened Docker / Tailscale Deployment

### 1-Scan Tailscale / LAN Pairing (`#pair=` & `vibemux://pair`)

1. Start `vibemux` with a high-entropy `VIBEMUX_TOKEN` (fail-closed requirement on non-loopback binds):
   ```bash
   export VIBEMUX_TOKEN="$(openssl rand -hex 32)"
   pnpm cli daemon start --host 0.0.0.0 --port 4390
   ```
   *(Static PWA assets and `/SKILL.md` serve cleanly on `GET`, while every `/api/*` and `/mcp` route requires `Authorization: Bearer` on non-loopback listeners; SSE query-string `?token=` is rejected with `401 QUERY_TOKEN_FORBIDDEN`, and direct loopback listeners reject proxy headers by design.)*
2. Mint a single-use, 5-minute QR grant (auto-detects **Tailscale > physical LAN IPv4 > loopback**, keeping the secret strictly inside the `#pair=` URL fragment — never sent to proxies or logs):
   ```bash
   pnpm cli pair
   # Override the embedded public/Tailscale base URL if needed:
   pnpm cli pair --base-url "https://mac.tailnet.ts.net"
   ```
   Scan from the native **iOS 26 `Vibemux` companion app** (`vibemux://pair?...` or `#pair=`) or mobile browser PWA to exchange the code for a scoped `vbm_*` bearer token.

### Hardened Docker / VPS / Swarm

The multi-stage [`Dockerfile`](Dockerfile) runs as non-root user `vibemux` (`uid 10001`) on `node:26-slim` (`python3` + `git`), mounts `/app` read-only, persists state only in `/data`, and exposes `:4390`. [`docker-compose.yml`](docker-compose.yml) binds `127.0.0.1:4390:4390` with `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, `init: true`, and `tmpfs: [/tmp]`:

```bash
export VIBEMUX_TOKEN="$(openssl rand -hex 32)"
docker compose up -d --build
VIBEMUX_TOKEN="$VIBEMUX_TOKEN" pnpm cli doctor --json
```

Optionally expose the loopback port privately over Tailscale Serve (`tailscale serve --bg 4390`).

---

## Workspace Layout

| Path | Role |
| --- | --- |
| `spec/` | Quint specifications and Dafny 4.11 `.proof.dfy` proofs (`138/138` obligations proved) |
| `packages/core/` | `@vibemux/core` — verified Effect 4 state machines, `OSC 7501` parser, rate-limit detector, secret scrubber, SHA-256 |
| `packages/daemon/` | `@vibemux/daemon` — zero-`node-gyp` PTY multiplexer, Node 26 `node:sqlite` WAL + FTS5 store, git worktree/checkpoint manager, loopback-guarded HTTP/SSE + MCP server (`:4390`) |
| `packages/cli/` | `@repo/cli` (`vibemux`) — scriptable `--json` CLI, `doctor` diagnostics, loopback `admin.token` auto-discovery, daemon supervisor, `mcp serve` stdio bridge |
| `apps/apple/` | Native Swift 6 / SwiftUI macOS 26 Tahoe (`VibemuxMac`) & iOS 26 (`VibemuxIOS`) Liquid Glass apps + `Vibemux.xcodeproj` + `scripts/build-app.sh` |
| `apps/app/` | `@repo/app` — frosted-glass Web Studio & Mobile PWA fallback over `/api/snapshot` and Bearer SSE (Cloudflare `workerd` + Alchemy) |
| `skills/vibemux/SKILL.md` | Agent-agnostic skill for Claude Code, Codex, Antigravity, OpenClaw, Hermes, ElizaOS v4, and MCP clients |

## License

[MIT](LICENSE)
