# vibemux

**100% MIT open-source Agent Multiplexer & Swarm Control Plane** built on **[Vibestack v0.7.2](https://github.com/SlopDotCash/vibestack)**, **VibeLang / Effect 4**, **Dafny 4.11 (`536/536` proved obligations)**, **Quint**, **Bombadil**, and **Node 26 `node:sqlite` (WAL + FTS5)**.

`vibemux` orchestrates your real, official coding harnesses — **`claude`**, **`codex`**, **`agy`**, **`opencode`**, shell panes, and Docker swarm containers — inside persistent PTY sessions and isolated git worktrees with **zero custom agent harness bloat**, **zero TOS-breaking proxies**, and **zero `node-gyp` native addons**.

- **1-Root-Chat-Per-Project + Child Sub-Agents + `notifyOnCompletion` & Child Alerts:** Strictly verified session tree with full `OSC 7501` Program Status Protocol support (colon-separated `key=value`, Base64 `msg`, `OSC 7501 ; ?` → `ok`), `$VIBEMUX_SESSION` / `$VIBEMUX_PROJECT` / `$VIBEMUX_URL` PTY env injection (`VIBEMUX_TOKEN` / `VIBEMUX_ADMIN_*` automatically stripped), official CLI `--permission-mode` presets (`supervised | auto-edits | full-access | plan`), mid-run FIFO prompt queueing/steering, race-free `wait` / `put` / `peek` orchestration, automatic parent wakeup on child completion (`--notify-on-completion`), live `blockedChildCount` child alerts, persistent SQLite WAL transcripts, and instant FTS5 search across active and archived chats.
- **Zero-Token Pre-Flight `gateScript` & Centralized `/mcp/up/:name` Auth Proxy:** Attach a shell `gateScript` (`PATCH /api/automations/:id/gate`, `POST /api/automations/:id/gate/test`, persistent `$VIBEMUX_GATE_STATE_FILE`, `VIBEMUX_TOKEN` stripped) that spends **0 LLM tokens** whenever exit `0` produces empty stdout. Route external MCP servers through `vibemux`'s centralized auth proxy (`vibemux mcp up add|ls|rm`, `/mcp/up/:name`) so Bearer/OAuth/custom headers are injected strictly server-side with **zero raw secrets** exposed in snapshots, API responses, or agent PTY environments.
- **Prompt Cache Frost Dial, Always-Resume, Keep-Awake, Dev Server Port Scanner & Undo-Close Grace Timer:** Real-time **Prompt Cache frost dial** (`warm | cooling | cold` countdown + cold-rebuild warning & cost estimate), bounded **Always-Resume** watchdog (`--always-resume`, `POST /api/sessions/:id/always-resume`) that auto-queues `resume` on transient API 5xx / quota resets, automatic macOS **Keep-Awake** (`caffeinate -i -w`, `GET/POST /api/keep-awake`) that releases immediately when all sessions and waits go idle, live descendant-PID **Dev Server port scanner** (`GET /api/sessions/:id/dev-servers`) paired with the Tailscale preview proxy, and an **Undo-Close grace timer** (`vibemux close --grace 60`, `vibemux undo-close <id>`) that keeps child PTYs alive until expiry while formally protecting root sessions.
- **OSC 7577 Authenticated Program Resume & Optional `rex` + `herdr-core` (`hc`) Bridges:** Per-pane CSPRNG `OSC 7577` HMAC tokens with strict timestamp windows, trust-rule policies (`vibemux resume status|rules`), and elevated-root opt-in protection so long-lived CLI tools recover safely across restarts. Optional, standalone-safe, zero-dependency `execFile`-only bridges for **Rex** (`vibemux rex status|ls`, `/api/rex/*`) and **herdr-core (`hc`)** (`vibemux herdr status|ls`, `/api/herdr/*`) let you inspect, capture, and steer external terminal workspaces without shell interpolation or requiring either tool to be installed.
- **Hidden Git Turn Checkpoints, Per-Turn Diff & Isolated Rollback:** Captures hidden `refs/vibemux/checkpoints/<sessionId>/<turn>` snapshots before prompts and on turn completion, serves secret-scrubbed per-turn unified diffs (`vibemux diff` / `vibemux_diff`), and rolls back isolated worktrees (`vibemux rollback` / `vibemux_rollback`) with a `409 WORKTREE_SHARED` guard whenever another live session shares the worktree.
- **Official CLI Isolation + Seamless Same-Worktree Failover:** Uses official CLI profile directories (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `AGY_ACCOUNT` / `AGY_CONFIG_DIR`) with rolling 5-hour & weekly quota tracking — never scraping session cookies or proxying private APIs. On rate limit, `vibemux` writes a `0o600` secret-scrubbed handoff checkpoint and fails over to the next ready account in the **same worktree** without losing state.
- **Any Agent Through Any Agent + 3 Dafny-Proved Safety Postures + Multi-Mac / Raspberry Pi / Linux VPS Fleet:** Dispatch prompts across local harnesses (`@claude`, `@codex`, `@agy`, `@opencode`), exact multi-device pairs (`@macbook-pro:claude`, `@mac-studio:codex`, `@vps-box:shell`), and remote mesh nodes via **18 MCP tools** (`stdio` + Streamable HTTP `POST /mcp`), scriptable JSON CLI (`--json`), or [`skills/vibemux/SKILL.md`](skills/vibemux/SKILL.md) (served live at `GET /SKILL.md` and `GET /.well-known/agent-skills/vibemux/SKILL.md`) — with idempotency keys, deny-by-default capability allowlists (`403 CAPABILITY_DENIED`), **3 human-only Safety Postures (`paranoid | supervised | autonomous`)**, human-only approval gates (`ActorHuman`), 1-click peer pairing, live latency/CLI ping, Bonjour `_vibemux._tcp` LAN discovery, and append-only audit logs.
- **Local Voice Stack (Bluebox `:4290` + Hex v3.8.1 Local HTTP `POST /processing` & `hex mcp`):** Loopback-only SSRF-guarded Bluebox TTS/STT relay (`/api/voice/{health,voices,speak,transcribe}`) alongside local **Hex v3.8.1** embedded transcription (`hex-local`), loopback `POST /processing` text post-processing (`/api/voice/processing` with graceful offline fallback to local vocabulary/cleanup rules), and read-only `hex mcp` availability detection.
- **Pinned `Vibe Coordinator`, Real Local Chats Discovery, Read-Only Nubstack `@vault` & Zero-Data-Loss Worktrees:** Singleton repo-agnostic `vibe-coordinator` master session (`auto | claude | codex`), live discovery/resume/handoff across real Antigravity, Claude Code, and Codex transcripts, strictly read-only `~/.nubstack/nubstack.db` FTS5 search & secret pointer labels, preset-only worktree verification + test-gated merges + attic bundle backups (`409 MACHINE_REJECTED` prune protection), and 1-scan Tailscale/LAN mobile pairing.
- **Native macOS 26 Tahoe & iOS 26 Liquid Glass Apps with Real Metal GPU `GhosttyKit` + Frosted Web Studio Fallback:** Real native Swift 6 / SwiftUI apps in [`apps/apple/`](apps/apple/) (`VibemuxMac` universal `arm64 + x86_64` with real Metal GPU `GhosttyKit` `_ghostty_init` linked + `VibemuxIOS` companion with Live Activities & interactive quick-reply/approval notifications) plus the frosted-glass Web Studio & Mobile PWA fallback in [`apps/app/`](apps/app/).

---

## Native macOS 26 Tahoe & iOS 26 Liquid Glass Apps (`apps/apple/`)

Requires **Xcode / Swift 6+** on macOS. [`apps/apple/Vibemux.xcodeproj`](apps/apple/Vibemux.xcodeproj) ships both native targets (`VibemuxMac` for macOS 26 Tahoe and `VibemuxIOS` for iOS 26 Companion, with graceful `.ultraThinMaterial` fallback on macOS 15 / iOS 18):

- **macOS (`VibemuxMac`):** Real **Metal GPU-accelerated `GhosttyKit`** (`libghostty` `_ghostty_init` linked into universal `arm64 + x86_64` `~/Applications/Vibemux.app`), native `NavigationSplitView` sidebar vibrancy, unified Liquid Glass toolbar (`Clean | Raw` `⌥⌘R`), Prompt Cache frost dial, Dev Server port pills, Undo-Close toast, OSC 7577 resume sheet, Rex sessions sheet, `⌘D` Diff & Checkpoints inspector, `⌘K` Command Palette with FTS5 transcript search, `⌘N` New Project, `⌘T` Spawn Sub-Agent, `⌘P` Pair Mobile QR, `⌘1`–`⌘9` session switching, and automatic loopback `~/.vibemux/admin.token` discovery on `127.0.0.1:4390`.
- **iOS (`VibemuxIOS`):** Native iOS 26 Liquid Glass `TabView` (`Sessions`, `Approvals`, `Quotas`), Lock Screen & Dynamic Island Live Activities, interactive approval & blocked-agent Quick Reply notifications, haptic human approval/rejection, `AVFoundation` QR scanner, and deep-link pairing via `vibemux://pair?...` and `#pair=`.

```bash
# Build real Metal GPU libghostty GhosttyKit.xcframework for Vibemux.app
./apps/apple/scripts/build-ghosttykit.sh

# Build, ad-hoc sign & install universal Release macOS app (~/Applications/Vibemux.app)
./apps/apple/scripts/build-app.sh release
open ~/Applications/Vibemux.app

# Verify Metal GhosttyKit (_ghostty_init), bridges, keepAwake & Nubstack health
vibemux doctor

# Build the native iOS 26 companion app for iOS Simulator via Vibemux.xcodeproj
xcodebuild -project apps/apple/Vibemux.xcodeproj -scheme VibemuxIOS \
  -destination 'generic/platform=iOS Simulator' build

# Run Swift 6 unit tests (VibemuxKit)
(cd apps/apple && swift test)
```

*(Prefer a browser or Linux/Windows host? Open the frosted-glass Web Studio fallback served directly at `http://127.0.0.1:4390` — see [`apps/app/README.md`](apps/app/README.md).)*

---

## Code Reviews & Model Connections

In **Automations**, choose a project and a diff, then select **Review with Claude + Codex**. The Mac invokes both local CLI reviewers through Smithers Fusions and saves their answers, the synthesis, and the run ID. Use `claude auth login` or `codex login` in the host's Terminal if a CLI reports signed out.

In **Settings → Model Connections**, provide an OpenAI-compatible base URL and exact model ID. **Test** verifies that the server lists that model. Choose **OpenCode CLI** and the saved connection when creating a project or spawning a child session (`--harness opencode --model-connection <id>`). On macOS, keyed connections store the API key in Keychain and expose only its presence to clients.

---

## Formally Verified Core (`536 / 536` Dafny 4.11 Obligations Proved)

Every critical invariant in `vibemux` is specified in Quint (`spec/`), simulation-tested (12,000 traces per model), replay-verified against generated TypeScript, explored by Bombadil, and **mathematically proved in Dafny 4.11** (`0` sorry, `0` unproved):

| Model | Module | Spec | Proved Obligations | Key Verified Invariants |
| --- | --- | --- | :---: | --- |
| **ControlPlaneApp** | `app` | [`spec/app/index.md`](spec/app/index.md) | **142 / 142** | Workspace/Quotas/Worktrees/Mesh navigation, split-pane layout, live voice reply/barge-in/dictation transitions, coordinator brain state, and active project preservation. |
| **StructuredTurns** | `core__turns` | [`spec/core/turns.md`](spec/core/turns.md) | **74 / 74** | Plan-before-Build proposals, explicit approval gates, idle-only mid-thread provider handoffs, conversation-first rollback, secret-safe Git tokens, and admin-only checked Git shipping. |
| **AgentBridge** | `core__bridge` | [`spec/core/bridge.md`](spec/core/bridge.md) | **65 / 65** | Unique task IDs & idempotency keys; **human-only approval/rejection & 3 Safety Postures (`paranoid \| supervised \| autonomous`)** formally block agent self-approval or posture escalation (`ActorAgent`); append-only audit ledger. |
| **OpsSafeguards** | `core__ops` | [`spec/core/ops.md`](spec/core/ops.md) | **54 / 54** | Zero-token `gateScript` skip invariant, zero raw MCP upstream secret egress into agent envs, undo-close `0..300s` grace buffer protecting root sessions, automatic keep-awake sleep release when idle, and bounded `always-resume` retry limits (`1..5`). |
| **AgentStatus** | `core__agentStatus` | [`spec/core/agentStatus.md`](spec/core/agentStatus.md) | **53 / 53** | Unified `OSC 7501` run-state lifecycle, monotonic turn bumps on leaving `working`, owner-only approval gates, wait evaluation, peek toggles, child-busy tracking, and checked local voice engine selection (`hexAvailable`). |
| **QuotaRouter** | `core__quota` | [`spec/core/quota.md`](spec/core/quota.md) | **50 / 50** | Active account is always registered & within 5h/weekly caps; cooldowns & weekly resets stay well-formed; strict cross-provider failover policy; clock & failover count never decrease. |
| **Osc7577Resume** | `core__resume` | [`spec/core/resume.md`](spec/core/resume.md) | **48 / 48** | Per-pane CSPRNG token generation, HMAC + clock-window verification ignoring forged/stale reports without altering stored records, rejection clearing on valid-MAC malformed payloads, owner-only trust policy, and elevated-root opt-in gate. |
| **SessionMux** | `core__session` | [`spec/core/session.md`](spec/core/session.md) | **27 / 27** | Every project owns one un-archivable root session; child IDs never collide with roots; `OSC 7501` `blocked` requires a non-empty reason; registered projects are never lost. |
| **WorktreeLifecycle** | `core__worktree` | [`spec/core/worktree.md`](spec/core/worktree.md) | **23 / 23** | Disk floor & active cap enforced on create; edits invalidate verification & stale backups; **zero-data-loss prune invariant** refuses pruning dirty/unmerged worktrees without a verified backup SHA. |
| **Total** | | | **536 / 536** | **0 sorry · 0 unproved** |

---

## Quickstart

Requires **Node 26+**, **pnpm 10+**, **Python 3** (zero-`node-gyp` PTY wrapper), **Git**, and **Dafny 4.11** for formal proof checks (`pnpm doctor --install-dafny`).

```bash
pnpm install
pnpm gen
pnpm build

# Verify Node, daemon, CLIs, Bluebox/Nubstack, Rex/Herdr/Hex bridges, Keep-Awake, skills & Metal GhosttyKit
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
pnpm check                   # Full formal verification (Quint + 536/536 Dafny proofs + Effect + Bombadil)
pnpm verify                  # Complete CI gate (build, typecheck, unit, Chromium browser, workerd deploy, check, lint)
pnpm quick                   # Fast local sweep (typecheck, unit tests, zero-warning ESLint & Stylelint)
pnpm test:deploy             # Offline Cloudflare workerd deployment verification
```

---

## Scriptable JSON CLI (`--json`)

Run via `pnpm cli <command> --json` inside the repo (or `vibemux <command> --json` when linked on `PATH`). Every command emits structured `{ "ok": true, "command": "...", "data": ... }` on stdout (or `{ "ok": false, "command": "...", "error": "...", "data": ... }` with non-zero exit code) and honors `VIBEMUX_PORT`, `VIBEMUX_HOST`, `VIBEMUX_URL`, `VIBEMUX_TOKEN`, and `VIBEMUX_HOME`.

| Command | Usage & Key Flags | Purpose |
| --- | --- | --- |
| `doctor` | `doctor [--url <url>] [--data-dir <dir>] [--home <dir>] [--bluebox-url <url>] [--token <tok>]` | 10-point readiness check: Node ≥26, daemon `:4390`, `admin.token` (`0600`), CLIs (`claude`, `codex`, `agy`, `opencode`, `git`, `python3`), Bluebox `:4290` + Nubstack CLI & vault health, optional `rex`/`herdr(hc)`/`hex` bridges, `keepAwake` (`caffeinate`), Remote & Screen readiness (Tailscale + macOS Screen Sharing `:5900` + `websockify`/noVNC), installed `SKILL.md`, and Metal `GhosttyKit` (`_ghostty_init`) in `~/Applications/Vibemux.app`. |
| `daemon` | `daemon <start\|stop\|status\|health> [--port 4390] [--host 127.0.0.1] [--data-dir ~/.vibemux] [--ui-dir <dir>] [--token <tok>] [--url <url>]` | Start, stop, or inspect the persistent `vibemuxd` control plane daemon. |
| `service` | `service print [--systemd\|--launchd] [--host 127.0.0.1] [--port 4390]` | Print a clean systemd user unit (`vibemux.service`) or macOS LaunchAgent plist (`dev.vibemux.daemon.plist`). |
| `status` | `status [--agents] [--package <name\|path>] [--url <url>]` | Inspect workspace packages/specs, or (`--agents`) live agent statuses sorted blocked-first with Prompt Cache frost state, Dev Server ports, `blockedChildCount`, `alwaysResume`, and `keepAwake` status. |
| `coordinator` | `coordinator [status \| brain <auto\|claude\|codex> \| ask <prompt...> [--mode steer\|queue\|raw]]` | Inspect, switch brains for, or prompt the pinned repo-agnostic Vibe Coordinator master session. |
| `project` | `project <add <name> <rootPath> [--harness claude\|codex\|agy\|opencode\|shell] [--branch develop] [--auto-merge] [--id <id>] \| ls>` | Register (atomically creating 1 root session) or list projects. |
| `chats` | `chats <ls [--source all\|antigravity\|claude\|codex] [--limit 30] \| read <source> <id> [--max-messages 120] \| resume <claude\|codex> <id> [--cwd <path>] [--permission-mode <mode>] \| handoff <source> <id> [--prompt <text>]>` | Discover, inspect (secret-scrubbed), 1-click resume, or hand off real local Antigravity, Claude Code, and Codex chats into Vibe Coordinator. |
| `ls` | `ls [--project <id>] [--archived]` | List sessions with status, `OSC 7501` state, harness, account, branch, and PID. |
| `spawn` | `spawn --project <id> [--parent <sid>] [--harness claude\|codex\|agy\|opencode\|shell\|docker] [--model-connection <id>] [--permission-mode supervised\|auto-edits\|full-access\|plan] [--account <id>] [--worktree <path>] [--branch <br>] [--command <cmd>] [--docker-image <img>] [--notify-on-completion] [--always-resume] [--no-pty]` | Spawn a persistent child sub-agent, shell, or Docker session with optional completion wakeup and bounded always-resume watchdog. |
| `run` | `run --project <id> --command <cmd> [--harness shell] [--wait] [--until done\|idle\|blocked] [--timeout 60] [--lines 200]` | Spawn a command session and optionally block over SSE until completion and return scrubbed output. |
| `send` | `send <sessionId> <prompt...> [--mode auto\|queue\|immediate\|raw] [--steer <qid>] [--cancel <qid>] [--no-submit] [--paste] [--from <agent>]` | Send input, raw VT100 PTY bytes (`--mode raw`), queue/steer/cancel mid-run prompts, or route `@claude`/`@codex`/`@agy`/`@<node>`/`@<node>:<harness>` mentions. |
| `put` | `put <sessionId> <prompt...> [--from <senderId>] [--no-submit]` | Send a prompt or inter-agent message to a session and wake any active `wait` cleanly. |
| `wait` | `wait <sessionId> [--after-turn N] [--output STR] [--children] [--timeout MS] [--waiter-session <sid>] [--until idle,done,blocked]` | Race-free wait for a session's turn completion, output substring, child agents, or legacy SSE state (exit `124` on SSE timeout). |
| `close` | `close <sessionId> [--grace 0-300] [--immediate]` | Close a child session into the undo-close grace buffer (default 60s, keeping PTY alive until expiry) or stop immediately. |
| `undo-close` | `undo-close <sessionId>` | Instantly restore a buffered child session before its undo-close grace timer expires. |
| `resume` | `resume <status <sessionId> \| rules>` | Inspect verified `OSC 7577` program resume records and trust-rule policy for a session (never exposes raw HMAC tokens). |
| `rex` | `rex <status \| ls>` | Inspect optional Rex backend status and list Rex sessions (standalone-safe when `rex` is not installed). |
| `herdr` | `herdr <status \| ls>` | Inspect optional `herdr-core` (`hc`) backend status and list spaces, tabs, and panes (standalone-safe when `hc` is not installed). |
| `attach` | `attach <sessionId> <filePath> [--mime <mimeType>] [--filename <name>]` | Upload an image (`png`, `jpeg`, `webp`, `gif`), PDF, or text file (≤12 MB) into a session for prompt context. |
| `attach-pty` | `attach-pty <sessionId> [--watch] [--reclaim] [--url <url>] [--token <tok>]` | Attach an interactive raw TTY (Ghostty, iTerm2, macOS/Linux/Windows terminal) to a live PTY stream with `SIGWINCH` resize sync and `Ctrl-]` detach. |
| `send-key` | `send-key <sessionId> <key>` | Send raw terminal keys (`Enter`, `Escape`, `Tab`, `C-c`, `C-d`, `C-z`, `Up`, `Down`, `Left`, `Right`, `Backspace`, `Space`). |
| `capture` | `capture <sessionId> [--lines 200] [--max-chars 65536]` | Capture secret-scrubbed terminal output and current `OSC 7501` status. |
| `checkpoints` | `checkpoints <sessionId>` | List hidden git turn checkpoints (`refs/vibemux/checkpoints/<sessionId>/<turn>`). |
| `diff` | `diff <sessionId> [--from <turn>] [--to <turn>]` | Show per-turn or working-tree numstat + secret-scrubbed unified git diff. |
| `rollback` | `rollback <sessionId> <turn>` | Roll back an isolated worktree to a checkpoint turn (`409 WORKTREE_SHARED` if shared). |
| `ask` | `ask <prompt...> [--target claude\|codex\|agy\|opencode\|<node>] [--project <id>] [--session <id>] [--harness <h>] [--from <agent>] [--approval] [--idempotency-key <k>]` | One-shot Any-Agent-Through-Any-Agent dispatch to a session, harness, or mesh node. |
| `search` | `search <query...> [--limit 25]` | Search active and archived session transcripts via SQLite FTS5. |
| `account` | `account <add --id <id> --provider claude\|codex\|agy [--label <l>] [--profile-dir <dir>] [--cap-5h 100] [--cap-weekly 500] \| ls \| policy --cross-provider true\|false>` | Register isolated official CLI accounts and configure cross-provider failover. |
| `quota` | `quota [status \| rate-limit <accountId> [--cooldown 1800] [--window 5h\|weekly] \| usage <accountId> [--tokens 1] [--window 5h\|weekly]]` | Inspect rolling 5h/weekly quota state, record usage, or trigger cooldown failover. |
| `worktree` | `worktree <scan [--root <path>] \| ls \| create --project <id> --branch <br> [--base <br>] \| verify <id> [--target quick\|check\|ios\|android\|browser] \| merge <id> \| backup <id> [--push <remote>] \| prune <id>>` | Full zero-data-loss git worktree lifecycle with attic bundle backup and `409` prune protection. |
| `node` | `node <add \| pair-peer \| ping \| bootstrap \| screen <nodeId> [<vncUrl\|auto\|clear>] [--https] \| policy \| ls \| ssh-hosts \| ssh \| approve \| reject>` | Register/pair peer Macs, probe live fleet latency & remote CLIs, validate & configure Tailscale VNC/noVNC screen URLs (refusing `0.0.0.0` / unsafe schemes), preview Pi/VPS/Mac setup scripts, open SSH PTYs, enforce capability allowlists, and approve/reject human-gated tasks. |
| `remote` | `remote <status \| screen-setup [--bind loopback\|tailscale] [--bind-host <ip>] [--novnc-port 6080] [--https-port 6443]>` | Probe Tailscale status/MagicDNS/IPv4, macOS Screen Sharing (`:5900`), `websockify`/noVNC, and Keep-Awake readiness, and print safe Tailscale-only `vnc://` links + loopback/Tailscale-bound noVNC commands (never `0.0.0.0`). |
| `vault` | `vault [status \| search <query...> [--limit 12] [--include-secrets true\|false]]` | Inspect read-only `~/.nubstack/nubstack.db` status and search FTS5 vault items + safe encrypted secret pointer labels (`cred_id` + `label` only). |
| `pair` | `pair [--base-url <url>] [--url <daemonUrl>]` | Generate a single-use 5-minute QR & `#pair=` link (auto-detects Tailscale > LAN > loopback). |
| `posture` | `posture [paranoid\|supervised\|autonomous]` | Inspect or set the human-only Dafny-verified bridge safety posture (`GET/PUT /api/posture`). |
| `config` | `config <show \| set-webhook <url> [--bearer <tok>] [--on-blocked true\|false] [--on-approval true\|false] [--on-done true\|false] [--clear] \| init-lua [--file <path>] [--force]>` | Inspect or update `~/.vibemux/config.json`, declarative `~/.vibemux/init.lua`, and `ntfy`/webhook push notifications. |
| `mcp` | `mcp <serve [--data-dir ~/.vibemux] \| attach --kind nubstack\|smthrs\|bluebox\|custom --name <name> --transport stdio\|http --target <cmdOrUrl> \| up <ls\|add --name <n> --target <url> [--auth none\|bearer\|oauth\|header] [--token-env <VAR>] [--header-name <H>]\|rm <name>> \| ls>` | Run the local stdio MCP server, attach external ecosystem MCP servers, or manage centralized `/mcp/up/:name` auth proxy upstreams. |
| `voice` | `voice <status \| voices \| speak --text "..." [--voice af_heart] [--model paradee-8m\|kokoro-82m] [--speed 1.0] [--out file.wav] \| transcribe --file audio.wav [--model phonon-2] [--language en]>` | Inspect Bluebox + Hex v3.8.1 voice health (`mcp` & local HTTP), list voices, synthesize secret-scrubbed WAV speech (≤400 chars), or transcribe audio (≤12 MB). |
| `skill` | `skill <path \| print \| install\|setup [--dry-run] [--targets claude,codex,agents] [--home <dir>]>` | Locate, print, or install `skills/vibemux/SKILL.md` into global Claude, Codex, and Agents skill folders. |
| `antigravity-sidecar` | `antigravity-sidecar [--install-manifest]` | Manage the local Antigravity IDE sidecar bridge manifest and connection. |
| `device` | `device [--app apps/app] [--port <n>] [--host <ipv4>]` | Serve the web studio on local Wi-Fi with hot reload and a scannable phone QR code. |
| `deploy` | `deploy [--stage <name>] [--dry-run] [--verify] [--destroy] [--url <url>]` | Plan, deploy, verify, or destroy Cloudflare Workers Static Assets via Alchemy. |

---

## MCP Server (18 Tools · `stdio` & Streamable HTTP)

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

### Streamable HTTP MCP, Centralized `/mcp/up/:name` Proxy & Skill Discovery

- **Streamable HTTP MCP:** `POST http://127.0.0.1:4390/mcp` (stateless JSON-RPC 2.0; returns `405` on non-POST; non-loopback requires `Authorization: Bearer $VIBEMUX_TOKEN` or a paired `vbm_*` token).
- **Centralized MCP Auth Proxy:** `POST /mcp/up/:name` forwards requests to registered upstream MCP servers (`vibemux mcp up add --name github --target https://... --auth bearer --token-env GITHUB_TOKEN`), injecting sealed auth headers strictly server-side so spawned agents never receive raw tokens.
- **Agent Skill HTTP Discovery:** `GET http://127.0.0.1:4390/SKILL.md` and `GET http://127.0.0.1:4390/.well-known/agent-skills/vibemux/SKILL.md`.

### Complete 18-Tool MCP Reference

| Tool | Required Args | Optional Args | Behavior |
| --- | --- | --- | --- |
| `vibemux_status` | *(none)* | — | Full control plane snapshot: projects, sessions, quotas, disk budget, mesh nodes, pending tasks, MCP attachments, keep-awake, prompt cache. |
| `vibemux_ls` | *(none)* | `projectId`, `includeArchived` | List projects, active/archived sessions, and detected official CLI harnesses. |
| `vibemux_spawn` | `projectId` | `harness`, `permissionMode`, `accountId`, `modelConnectionId`, `worktreePath`, `branch`, `dockerImage`, `parentId`, `notifyOnCompletion`, `alwaysResume` | Spawn a persistent child agent, shell, or Docker session under an existing project. |
| `vibemux_send` | `sessionId`, `text` | `submit`, `paste`, `mode` (`auto \| queue \| immediate`) | Send input or an `@claude`/`@codex`/`@agy`/`@node` routed prompt to a session (`ActorAgent`). |
| `vibemux_capture` | `sessionId` | `maxChars` (default `16384`) | Return secret-scrubbed terminal output and latest `OSC 7501` status. |
| `vibemux_ask` | `prompt` | `sessionId`, `projectId`, `target`, `waitMs` (`0..10000`), `requiresApproval` | Route a prompt to a session, harness, or mesh node (remote nodes default `requiresApproval: true` for agents). |
| `vibemux_search` | `query` | `limit` (default `25`) | Full-text search across active and archived session transcripts via SQLite FTS5. |
| `vibemux_quota` | *(none)* | `action` (`status \| register \| usage \| rate_limit \| policy`), `accountId`, `provider`, `label`, `profileDir`, `cap5h`, `capWeekly`, `tokens`, `cooldownSeconds`, `window` (`5h \| weekly \| unknown`), `allowCrossProviderFailover` | Inspect/register quota profiles, record usage, trigger rate-limit cooldown failover, or toggle cross-provider failover. |
| `vibemux_worktrees` | *(none)* | `action` (`list \| scan \| verify \| merge \| backup \| prune`), `worktreeId`, `target` (`quick \| check \| ios \| android \| browser`), `pushRemote` | Manage git worktrees with preset-only verification (custom shell commands rejected `400`) and zero-data-loss prune protection (`409`). |
| `vibemux_bridge_dispatch` | `targetNodeId`, `prompt` | `targetHarness`, `sourceHarness`, `idempotencyKey`, `requiresApproval` | Dispatch a cross-agent/cross-machine task with idempotency and capability allowlist checks (remote targets default `requiresApproval: true`). |
| `vibemux_bridge_approve` | `taskId` | `decision` (`approve \| reject`) | **Human-only gate (`ActorHuman`):** MCP agent callers (`ActorAgent`) are formally refused with `403 HUMAN_APPROVAL_REQUIRED`; humans approve via CLI (`vibemux node approve`) or macOS/iOS/Web UI. |
| `vibemux_diff` | `sessionId` | `fromTurn`, `toTurn` | Return per-turn or working-tree git numstat and secret-scrubbed unified diff. |
| `vibemux_rollback` | `sessionId`, `turn` | — | Roll back an isolated worktree to a hidden git checkpoint turn (`409 WORKTREE_SHARED` if shared). |
| `vibemux_wait` | `sessionId` | `afterTurn`, `output`, `children`, `timeoutMs`, `waiterSessionId` | Race-free wait for turn completion, matching output, child completion, or incoming message. |
| `vibemux_put` | `sessionId`, `prompt` | `text`, `submit`, `from` | Send a prompt or message to a session and wake any active waiter cleanly. |
| `vibemux_agent_status` | *(none)* | — | Live `OSC 7501` and heuristic agent statuses across all sessions, sorted blocked-first, with prompt cache frost state, dev server ports, child alerts, and keep-awake status. |
| `vibemux_rex_sessions` | *(none)* | `sessionId` | Inspect optional Rex backend status and list or inspect Rex sessions without requiring Rex to be installed. |
| `vibemux_resume_status` | `sessionId` | — | Inspect a session's verified `OSC 7577` program resume record and trust-rule evaluation (never exposes raw tokens). |

---

## Ecosystem Integration: Bluebox, Hex v3.8.1, Nubstack, Smithers, Rex & Herdr

`vibemux` sits cleanly side-by-side on localhost with zero port conflicts:

| Service | Default Port / CLI | Role | Integration |
| --- | :---: | --- | --- |
| **vibemux** | **`:4390`** | Agent Multiplexer & Swarm Control Plane | `pnpm cli daemon start --port 4390` |
| **Bluebox** | **`:4290`** | Local-first Voice OS & Agent Phone (Human Airgap) | `pnpm cli mcp attach --kind bluebox --name bluebox --transport http --target "http://127.0.0.1:4290/mcp" --json` |
| **Hex v3.8.1** | `hex` CLI / local HTTP | Local dictation, `POST /processing` & read-only `hex mcp` | Auto-detected via `hex` binary & loopback `local-api.json` (`GET /api/voice/health`, `POST /api/voice/processing`) |
| **Nubstack** | **`:4180`** (or stdio) | Personal & Team Knowledge Vault MCP (`~/.nubstack`) | `pnpm cli mcp attach --kind nubstack --name vault --transport stdio --target "nubstack mcp --data-dir ~/.nubstack --grant default --actor vibemux" --json` |
| **Smithers (`smthrs`)** | stdio / HTTP | Durable Workflow Engine & Multi-Model Fusions | `pnpm cli mcp attach --kind smthrs --name smithers --transport stdio --target "smthrs mcp serve" --json` |
| **Rex** *(optional)* | `rex` CLI | Optional external terminal multiplexer bridge | `vibemux rex status\|ls`, `GET /api/rex/{status,sessions}`, `POST /api/rex/blocks/:id/{capture,send}` |
| **herdr-core (`hc`)** *(optional)* | `hc` CLI | Optional persistent terminal spaces/tabs/panes bridge | `vibemux herdr status\|ls`, `GET /api/herdr/{status,sessions}`, `POST /api/herdr/panes/:id/{capture,send}` |

### Hardened Loopback-Only Voice Relay & Hex v3.8.1 Compatibility (`/api/voice/*`)

- **Hard SSRF & Airgap Guard:** Bluebox (`:4290`) and Hex local HTTP (`local-api.json` / `VIBEMUX_HEX_LOCAL_API_URL`) are strictly restricted to loopback `http://127.0.0.1`, `http://localhost`, and `http://[::1]` (`403 BLUEBOX_LOOPBACK_ONLY` / `403 HEX_LOOPBACK_ONLY`), symlink discovery files are refused, and Bluebox only proxies read-only Voice OS endpoints (`/health`, `/voices`, `/tts/bytes`, `/stt/transcribe`) — never `/call*`, `/allowlist*`, `/voices/clone`, `/oauth*`, or `/console`.
- **`GET /api/voice/health`** — Returns `200` JSON combining Bluebox readiness (`available`, `blueboxUrl`, `voices`, models) with **`hex`** availability (`binaryAvailable`, `version`, `mcpAvailable`, `localApiAvailable`, `localApiUrl`, `processingAvailable`, never exposing Bearer tokens).
- **`POST /api/voice/processing`** — Sends secret-scrubbed dictation text to Hex v3.8.1's local `POST /processing` endpoint when reachable, and seamlessly falls back to `vibemux`'s built-in vocabulary & cleanup rules (`engine: "local-fallback"`) whenever Hex local HTTP is offline, disabled (`403`), unavailable (`409`), or busy (`429`).
- **`GET /api/voice/voices`**, **`POST /api/voice/speak`**, **`POST /api/voice/transcribe`**, **`GET/PATCH /api/voice/config`**, **`GET/POST /api/voice/history`** — Full voice synthesis (≤400 chars), transcription (Bluebox or `hex-local` with optional `process=global` response support), vocabulary/cleanup config, and 7-day rolling dictation history.

---

## Mobile Pairing, Always-On Phone-to-Mac & Screen Control

### 1-Scan Tailscale / LAN Pairing (`#pair=` & `vibemux://pair`)

1. Start `vibemux` with a high-entropy `VIBEMUX_TOKEN` (fail-closed requirement on non-loopback binds):
   ```bash
   export VIBEMUX_TOKEN="$(openssl rand -hex 32)"
   pnpm cli daemon start --host 0.0.0.0 --port 4390
   ```
   *(Recommended for Tailscale Serve: keep the daemon bound strictly to `127.0.0.1:4390` — never `0.0.0.0` — with `VIBEMUX_TOKEN` AND `VIBEMUX_TRUST_TAILSCALE_SERVE=1`, then publish privately via `tailscale serve --bg --https=4390 http://127.0.0.1:4390`. When `VIBEMUX_TRUST_TAILSCALE_SERVE=1` and `VIBEMUX_TOKEN` are both set, loopback-socket Tailscale Serve requests carrying `*.ts.net` MagicDNS host + `x-forwarded-for`/`x-forwarded-proto: https` are classified strictly as non-loopback: static PWA `/`, `/SKILL.md`, `/.well-known/*`, minimal `/api/health`, and pairing exchange work over HTTPS, while `/api/status`, `/api/sessions`, `/mcp`, and all control-plane endpoints fail closed with `401` unless authenticated via `Authorization: Bearer`. Without `VIBEMUX_TRUST_TAILSCALE_SERVE=1` or without `VIBEMUX_TOKEN`, proxy headers are rejected with `403`; SSE query-string `?token=` is always rejected with `401 QUERY_TOKEN_FORBIDDEN`.)*
2. Mint a single-use, 5-minute QR grant (auto-detects **Tailscale > physical LAN IPv4 > loopback**, keeping the secret strictly inside the `#pair=` URL fragment):
   ```bash
   pnpm cli pair
   pnpm cli pair --base-url "https://mac.tailnet.ts.net"
   ```
   Scan from the native **iOS 26 `Vibemux` companion app** (`vibemux://pair?...` or `#pair=`) or mobile browser PWA to exchange the code for a scoped `vbm_*` bearer token.

### Always-On Phone-to-Mac + Screen Control (Tailscale + macOS Screen Sharing + Keep-Awake)

Control your Mac's coding agents AND full macOS desktop securely from your iPhone/Android anywhere — with zero router port forwarding and zero `0.0.0.0` VNC exposure:

1. **Verify Tailscale, macOS Screen Sharing (`:5900`), `websockify`/noVNC & Keep-Awake:**
   ```bash
   vibemux remote status --json
   vibemux remote screen-setup
   vibemux doctor --json
   ```
2. **Enable macOS Screen Sharing & Keep-Awake on your Mac:**
   - Open **System Settings → General → Sharing → Screen Sharing → On** (allow only your Mac user; never port-forward TCP `5900` on your router).
   - Keep the Mac plugged in with **Keep-Awake** armed (automatically invokes `/usr/bin/caffeinate -i` while sessions run or wait, controllable from the Web Studio / Mobile PWA **Remote & Screen Control** panel or `POST /api/keep-awake`).
3. **Connect from your phone (Native VNC or Browser PWA noVNC):**
   - **Native iOS / Android VNC (**Screens 5**, **Jump Desktop**, **RealVNC Viewer**):** use the Tailscale-only `vnc://<tailscale-ip>` (or `vnc://<mac>.<tailnet>.ts.net`) link printed by `vibemux remote screen-setup` and tap **Screen → Open Mac Screen (VNC)** directly inside the Mobile PWA.
   - **Mobile Browser / PWA (noVNC over Tailscale Serve HTTPS):** bind `websockify` strictly to `127.0.0.1` (or your Tailscale IP — **never `0.0.0.0`**) and publish privately over HTTPS:
     ```bash
     websockify --web /opt/homebrew/share/novnc 127.0.0.1:6080 127.0.0.1:5900
     tailscale serve --bg --https=6443 http://127.0.0.1:6080
     ```
4. **Save the screen URL to your local node for 1-tap launch in Web Studio / Mobile PWA:**
   ```bash
   vibemux node screen local auto --json          # saves vnc://<tailscale-ip>
   vibemux node screen local auto --https --json  # saves https://<magicdns>:6443/vnc.html
   ```
   *(All screen URLs and bind hosts are strictly validated at CLI, daemon, and UI boundaries — refusing `0.0.0.0`, `::`, embedded credentials, and non-`vnc`/`http`/`https` schemes.)*

### Hardened Docker / VPS / Swarm

The multi-stage [`Dockerfile`](Dockerfile) runs as non-root user `vibemux` (`uid 10001`) on `node:26-slim` (`python3` + `git`), mounts `/app` read-only, persists state only in `/data`, and exposes `:4390`. [`docker-compose.yml`](docker-compose.yml) binds `127.0.0.1:4390:4390` with `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, `init: true`, and `tmpfs: [/tmp]`:

```bash
export VIBEMUX_TOKEN="$(openssl rand -hex 32)"
docker compose up -d --build
VIBEMUX_TOKEN="$VIBEMUX_TOKEN" pnpm cli doctor --json
```

Optionally expose the loopback port privately over Tailscale Serve (`tailscale serve --bg 4390`).

---

## MIT Self-Hosted Core vs Optional Hosted Fleet Relay / Team Tier

| Capability | MIT Self-Hosted Core *(this repository)* | Optional Hosted Fleet Relay / Team Tier *(managed add-on)* |
| --- | --- | --- |
| **Control Plane Daemon, PTY Mux & SQLite FTS5** | **100% MIT** — local loopback, LAN, Docker, or Tailscale | Connects seamlessly to your MIT daemons with zero lock-in |
| **CLI (`--json`), 18-Tool MCP Server & `/mcp/up/:name` Auth Proxy** | **100% MIT** — full local & peer mesh orchestration | Optional managed relay endpoints & org-wide policy sync |
| **Formally Verified Core (`spec/` + Dafny + Quint + Bombadil)** | **100% MIT** — all specs, proofs, and state machines included | Runs the exact same verified open-source core |
| **Native macOS/iOS Apps (`apps/apple/`) & Web Studio (`apps/app/`)** | **100% MIT** — build locally, self-sign, or deploy to your own Workers | Optional hosted push/relay & zero-config NAT traversal across teams |
| **Multi-User Org Features** | Single-operator & peer-paired Tailscale/LAN mesh | Optional team SSO/RBAC, centralized audit retention, and hosted fleet relay |

Everything in this repository is permanently MIT-licensed, runs 100% offline/locally with zero telemetry or license checks, and requires no hosted service.

---

## Workspace Layout

| Path | Role |
| --- | --- |
| `spec/` | Quint specifications and Dafny 4.11 proofs (`536/536` obligations proved across 9 verified models) |
| `packages/core/` | `@vibemux/core` — verified Effect 4 state machines (`quota`, `bridge`, `session`, `worktree`, `turns`, `agentStatus`, `resume`, `ops`), `OSC 7501` parser, rate-limit detector, secret scrubber, SHA-256 |
| `packages/daemon/` | `@vibemux/daemon` — zero-`node-gyp` PTY multiplexer, Node 26 `node:sqlite` WAL + FTS5 store, zero-token `gateScript` evaluator, `/mcp/up/:name` auth proxy, Prompt Cache tracker, Always-Resume watchdog, Keep-Awake guard, Dev Server port scanner, `OSC 7577` resume tracker, optional `rex` & `herdr-core` (`hc`) bridges, Bluebox + Hex v3.8.1 voice integration, HTTP/SSE + 18-tool MCP server (`:4390`) |
| `packages/cli/` | `@repo/cli` (`vibemux`) — scriptable `--json` CLI (42 commands), 10-point `doctor` diagnostics, `remote status\|screen-setup`, loopback `admin.token` auto-discovery, daemon supervisor, `mcp serve` stdio bridge |
| `apps/apple/` | Native Swift 6 / SwiftUI macOS 26 Tahoe (`VibemuxMac` with real Metal GPU `GhosttyKit`) & iOS 26 (`VibemuxIOS`) Liquid Glass apps + `Vibemux.xcodeproj` + `scripts/build-ghosttykit.sh` & `scripts/build-app.sh` |
| `apps/app/` | `@repo/app` — frosted-glass Web Studio & Mobile PWA fallback over `/api/snapshot` and Bearer SSE (Cloudflare `workerd` + Alchemy) |
| `skills/vibemux/SKILL.md` | Canonical agent-agnostic skill for Claude Code, Codex, Antigravity, OpenClaw, Hermes, ElizaOS v4, and MCP clients |

## License

[MIT](LICENSE)
