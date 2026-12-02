# vibemux

**100% MIT open-source Agent Multiplexer & Swarm Control Plane** built on **[Vibestack v0.3.0](https://github.com/lalalune/vibestack)**, **VibeLang / Effect 4**, **Dafny 4.11**, **Quint**, and **Bombadil** on **Node 26**.

`vibemux` orchestrates your real, official coding harnesses — **`claude`**, **`codex`**, **`agy`**, shell panes, and Docker swarm containers — inside persistent PTY sessions and isolated git worktrees with **zero custom agent harness bloat** and **zero `node-gyp` native addons**.

- **1-Root-Chat-Per-Project + Child Sub-Agents + Prompt Queueing:** Strict formally verified session tree with full Mitchell Hashimoto / Rex `OSC 7501` Program Status Protocol wire support (colon-separated `key=value`, Base64 `msg`, `OSC 7501 ; ?` feature query reply), `$VIBEMUX_SESSION` / `$VIBEMUX_PROJECT` / `$VIBEMUX_URL` PTY env injection, official CLI `--permission-mode` presets (`supervised` | `auto-edits` | `full-access` | `plan`), mid-run FIFO prompt queueing/steering, persistent SQLite WAL transcripts, and instant FTS5 search across active and archived chats.
- **Hidden Git Turn Checkpoints, Per-Turn Diff & Isolated Rollback:** Automatically captures hidden `refs/vibemux/checkpoints/<sessionId>/<turn>` snapshots before prompts and on turn completion, serves secret-scrubbed per-turn unified diffs (`vibemux diff` / `vibemux_diff`), and safely rolls back isolated worktrees (`vibemux rollback` / `vibemux_rollback`) with a `409 WORKTREE_SHARED` guard whenever another live session shares the worktree.
- **Official CLI Isolation + Seamless Same-Worktree Failover:** Uses official CLI profile variables (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `AGY_ACCOUNT` / `AGY_CONFIG_DIR`) with rolling 5-hour & weekly quota tracking. On rate limit, `vibemux` writes a `0o600` secret-scrubbed handoff checkpoint and fails over onto the next ready account in the **same worktree** without losing state.
- **Any Agent Through Any Agent:** Dispatch prompts across harnesses (`@claude`, `@codex`, `@agy`) and remote machines (`@mac-mini`, `@win-gpu`, `@linux-vps`, `@docker-swarm`) via MCP (`stdio` + Streamable HTTP `POST /mcp`), Rex-grade scriptable JSON CLI (`--json`), or [`skills/vibemux/SKILL.md`](skills/vibemux/SKILL.md) — with idempotency keys, deny-by-default node capability policies, human approval gates, and append-only audit logs.
- **Zero-Data-Loss Git Worktree Lifecycle & Tailscale Mobile PWA:** Discovers managed and rogue (`.claude`/`.codex`/`.agy`) worktrees, enforces disk-space floors and active caps, runs test-gated merges to `develop`, creates secret-scanned attic bundles (`~/.vibemux/attic/*.bundle`), and **formally refuses (`HTTP 409`) to prune any dirty or unmerged worktree without a verified backup SHA**. Pair your phone in one scan via `pnpm cli pair` (single-use `#pair=` fragment QR over Tailscale/LAN) with zero-dep Web Speech browser voice dictation in the mobile PWA composer.

- **Native SwiftUI macOS + iOS App (`apps/apple/`) & Conductor × Rex Workspace:** Real native macOS `.app` (`Vibemux.app`) + iOS companion sharing Swift 6 `VibemuxKit` over HTTP + Bearer SSE — quiet translucent left sidebar, edge-to-edge ANSI terminal canvas, `⌘D` right-hand Diff & Checkpoints split inspector, `⌘K` Command Palette with FTS5 archive search, and clean modal sheets (matching the redesigned `apps/app/` web fallback).

---

## Native macOS & iOS App (`apps/apple/`)

Requires **Xcode / Swift 6+** on macOS:

```bash
# Build & ad-hoc sign the native macOS app bundle
./apps/apple/scripts/build-app.sh release

# Launch Vibemux.app natively on macOS (connects live to 127.0.0.1:4390)
open apps/apple/build/Vibemux.app

# Run Swift unit tests and verify iOS Simulator target
(cd apps/apple && swift test)
(cd apps/apple && xcodebuild -scheme VibemuxKit -destination 'generic/platform=iOS Simulator' build)
```

---

## Formally Verified Core (138 / 138 Dafny 4.11 Proof Obligations)

Every critical invariant in `vibemux` is specified in Quint (`spec/`), checked across 60,000 simulated traces + replay traces + Bombadil UI exploration, and **100% mathematically proved in Dafny 4.11** (zero `sorry`, zero `assume`, zero `unproved`, zero rule weakening):

| Model | Spec & Proof | Proved Obligations | Key Verified Invariants |
| --- | --- | :---: | --- |
| **QuotaRouter** | [`spec/core/quota.md`](spec/core/quota.md) / [`.proof.dfy`](spec/core/quota.proof.dfy) | **50 / 50** | Active account is always registered & within limits; rolling 5h/weekly cooldowns & weekly resets stay well-formed; strict cross-provider failover scope; clock & failover count never decrease. |
| **SessionMux** | [`spec/core/session.md`](spec/core/session.md) / [`.proof.dfy`](spec/core/session.proof.dfy) | **27 / 27** | Every project owns one un-archivable root session; children never collide with root IDs; `OSC 7501` `blocked` requires a reason; projects are never lost. |
| **WorktreeLifecycle** | [`spec/core/worktree.md`](spec/core/worktree.md) / [`.proof.dfy`](spec/core/worktree.proof.dfy) | **23 / 23** | Disk-floor & active worktree cap enforced on create; edits invalidate verification & stale backups (`WtDirty`); **zero-data-loss prune invariant** refuses pruning dirty/unmerged worktrees without a verified backup SHA. |
| **AgentBridge** | [`spec/core/bridge.md`](spec/core/bridge.md) / [`.proof.dfy`](spec/core/bridge.proof.dfy) | **34 / 34** | Unique idempotency keys & task IDs; **human-only approval/rejection (`ActorHuman`)** formally blocks agent self-approval (`ActorAgent`); append-only audit ledger. |
| **UiNav** | [`spec/app/index.md`](spec/app/index.md) | **4 / 4** | Control Plane navigation (`Workspace`, `Quotas`, `Worktrees`, `Mesh`) preserves active project state across desktop and mobile PWA views. |

---

## Quickstart

Requires **Node 26+**, **pnpm 10+**, **Python 3** (for zero-`node-gyp` PTY multiplexing), **Git**, and **Dafny 4.11** for formal proof runs (`pnpm doctor --install-dafny`).

```bash
pnpm install
pnpm gen
pnpm build

# Start the persistent control plane daemon (API + Streamable HTTP MCP + Mobile PWA UI)
pnpm cli daemon start --port 4390
```

Open `http://127.0.0.1:4390` for the live Control Plane PWA (`vibemux` defaults to `:4390` so it coexists cleanly with `bluebox` on `:4290`), or drive everything from your terminal or any coding agent.

### Development, Verification & Proofs

```bash
# Live dev mode (Control Plane app + Vibestack Studio)
pnpm dev

# Build all workspace packages (design system, UI, core, daemon, Control Plane PWA)
pnpm build

# Full formal verification pipeline (Quint + 138/138 Dafny proofs + Effect tests + Bombadil)
pnpm check

# Complete CI gate (build, typecheck, unit, Chromium browser, Cloudflare workerd test:deploy, check, lint)
pnpm verify

# Fast local sweep (typecheck, unit tests, zero-warning ESLint & Stylelint)
pnpm quick

# Offline Cloudflare workerd deployment verification
pnpm test:deploy

# Package-targeted tests
pnpm --filter @vibemux/core test
pnpm --filter @vibemux/daemon test
pnpm --filter @repo/cli test
pnpm --filter @repo/app test:browser
pnpm --filter @repo/app test:deploy
```

---

## Scriptable JSON CLI (`--json`)

Every subcommand works in human mode or machine-parseable `--json` mode (reads `VIBEMUX_PORT` / `VIBEMUX_URL` / `VIBEMUX_TOKEN` / `VIBEMUX_HOME`):

```bash
# Daemon lifecycle
pnpm cli daemon start --port 4390 --data-dir ~/.vibemux --json
pnpm cli daemon status --json
pnpm cli daemon health --json
pnpm cli daemon stop --json

# Projects, persistent sessions, one-shot run --wait, send-key & prompt queueing
pnpm cli project add api /path/to/api --harness claude --json
pnpm cli spawn --project api --harness codex --permission-mode auto-edits --worktree /path/to/api/.worktrees/feat-auth --json
pnpm cli run --project api --command "pnpm test" --wait --until done --timeout 120 --lines 200 --json
pnpm cli ls --project api --json
pnpm cli send <sessionId> "Implement token rotation tests" --mode auto --json
pnpm cli send <sessionId> "Follow up with negative PKCE tests" --mode queue --json
pnpm cli send <sessionId> --steer <queueId> --json
pnpm cli send <sessionId> --cancel <queueId> --json
pnpm cli send-key <sessionId> C-c --json
pnpm cli wait <sessionId> --until idle,done,blocked --timeout 120 --json
pnpm cli capture <sessionId> --lines 200 --json
pnpm cli search "token rotation" --json

# Hidden git turn checkpoints, per-turn diff & isolated rollback
pnpm cli checkpoints <sessionId> --json
pnpm cli diff <sessionId> --from 1 --to 2 --json
pnpm cli rollback <sessionId> 1 --json

# Official CLI accounts & quota failover
pnpm cli account add --id claude-work --provider claude --label "Work" --profile-dir ~/.claude-work --cap-5h 100 --cap-weekly 500 --json
pnpm cli account policy --cross-provider true --json
pnpm cli quota --json
pnpm cli quota rate-limit claude-work --cooldown 1800 --window 5h --json

# Zero-data-loss git worktrees
pnpm cli worktree scan --root /path/to/api --json
pnpm cli worktree verify <worktreeId> --target quick --json
pnpm cli worktree merge <worktreeId> --json
pnpm cli worktree backup <worktreeId> --json
pnpm cli worktree prune <worktreeId> --json

# Any-Agent-Through-Any-Agent mesh, capability policies, approvals & QR pairing
pnpm cli node add --id win-gpu --name "Windows GPU" --kind WindowsGpu --endpoint https://win-gpu.tailnet.ts.net:4390 --capabilities claude,codex --json
pnpm cli node policy win-gpu --online true --capabilities claude,codex --json
pnpm cli ask "Run CUDA eval suite" --target win-gpu --approval --json
pnpm cli node approve <taskId> --json
pnpm cli node reject <taskId> --json
pnpm cli pair --json

# Install or print agent SKILL.md (copies into ~/.claude, ~/.codex, ~/.agents)
pnpm cli skill setup --dry-run --json
pnpm cli skill setup --targets claude,codex,agents --json
pnpm cli skill path
pnpm cli skill print
```

---

## MCP Configuration (Antigravity, Claude Code, Codex, AlphaPhone)

`vibemux` exposes **13 MCP tools** (`vibemux_status`, `vibemux_ls`, `vibemux_spawn`, `vibemux_send`, `vibemux_capture`, `vibemux_ask`, `vibemux_search`, `vibemux_quota`, `vibemux_worktrees`, `vibemux_bridge_dispatch`, `vibemux_bridge_approve`, `vibemux_diff`, `vibemux_rollback`) over both **stdio** and **stateless Streamable HTTP (`POST /mcp`)**.

### Stdio MCP (`mcp_config.json` / Claude Code / Codex / Antigravity)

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

### Streamable HTTP MCP (Live Daemon / AlphaPhone / Remote Agents)

Point any Streamable HTTP MCP client at `POST http://127.0.0.1:4390/mcp` (or `https://<your-host>.tailnet.ts.net/mcp` with `Authorization: Bearer $VIBEMUX_TOKEN`).

---

## Ecosystem Integrations

### Attaching `nubstack` (Personal & Team Vault MCP)

```bash
# Local stdio vault (no OAuth dance)
pnpm cli mcp attach --kind nubstack --name vault --transport stdio \
  --target "nubstack mcp --data-dir ~/.nubstack --grant default --actor vibemux" --json

# Running nubstack Streamable HTTP server
pnpm cli mcp attach --kind nubstack --name team-vault --transport http \
  --target "http://127.0.0.1:4100/mcp" --json
```

### Attaching `smthrs` / Smithers (Durable Workflow Engine)

```bash
pnpm cli mcp attach --kind smthrs --name smithers --transport stdio \
  --target "smthrs mcp serve" --json
```

### Attaching `bluebox` (Local Voice OS & Agent Phone)

`vibemux` defaults to port **`:4390`** so it coexists cleanly with your running `bluebox` daemon on **`:4290`**:

```bash
# Attach live Bluebox daemon over Streamable HTTP (probes http://127.0.0.1:4290/health)
pnpm cli mcp attach --kind bluebox --name bluebox --transport http \
  --target "http://127.0.0.1:4290/mcp" --json

# Or attach Bluebox over local stdio MCP
pnpm cli mcp attach --kind bluebox --name bluebox-stdio --transport stdio \
  --target "bluebox mcp --stdio --data-dir ~/.bluebox" --json
```

### AlphaPhone, Tailscale QR Pairing & Mobile PWA

1. Start `vibemux` with a strong admin `VIBEMUX_TOKEN` — on `0.0.0.0` (so local `127.0.0.1` + LAN/Tailscale both connect), directly on your Tailscale IP, or inside Docker (`docker compose up -d`):
   ```bash
   export VIBEMUX_TOKEN="$(openssl rand -hex 32)"
   pnpm cli daemon start --host 0.0.0.0 --port 4390
   # Or bind exclusively to your Tailscale interface:
   # pnpm cli daemon start --host "$(tailscale ip -4)" --port 4390
   ```
   *(Static PWA assets serve cleanly on `GET /` so mobile browsers can load and redeem `#pair=`; every `/api/*` and `/mcp` endpoint enforces `Authorization: Bearer $VIBEMUX_TOKEN` or a paired `vbm_*` bearer token on non-loopback listeners, while direct loopback `127.0.0.1` rejects proxy headers by design.)*
2. Pair your phone in one scan with a single-use, 5-minute QR pairing grant (secret stays inside the `#pair=` URL fragment, never sent to proxies or logs):
   ```bash
   VIBEMUX_TOKEN="$VIBEMUX_TOKEN" pnpm cli pair
   # If bound exclusively to your Tailscale IP:
   # VIBEMUX_TOKEN="$VIBEMUX_TOKEN" pnpm cli pair --url "http://$(tailscale ip -4):4390"
   ```
   Or click **Pair Mobile** in the desktop Control Plane top bar. The mobile PWA redeems `#pair=` into a `vbm_*` bearer token, strips the fragment via `history.replaceState`, streams live ANSI panes + git diffs, and includes zero-dep **Web Speech API voice dictation** directly inside the `@mention` composer.
3. Optionally expose the Dockerized loopback port with Tailscale Serve (`tailscale serve --bg 4390`) or connect **AlphaPhone** to `https://<host>.tailnet.ts.net/mcp` with `Authorization: Bearer $VIBEMUX_TOKEN`.
4. For local Wi-Fi testing during development, `pnpm cli device` serves the Vite dev server with a scannable QR code.

---

## Hardened Docker / VPS / Swarm Deployment

The multi-stage [`Dockerfile`](Dockerfile) builds on `node:26-slim` with `python3` and `git`, prunes devDependencies for a slim runtime image, mounts `/app` root-owned read-only to non-root user `vibemux` (`uid 10001`), persists writable state only in `/data`, and enforces a fail-closed `VIBEMUX_TOKEN` requirement whenever bound to `0.0.0.0`.

```bash
export VIBEMUX_TOKEN="$(openssl rand -hex 32)"
docker compose up -d --build

# Verify health and drive the containerized control plane from the host CLI
VIBEMUX_TOKEN="$VIBEMUX_TOKEN" pnpm cli daemon health --json
VIBEMUX_TOKEN="$VIBEMUX_TOKEN" pnpm cli ls --json
```

[`docker-compose.yml`](docker-compose.yml) binds `127.0.0.1:4390:4390` by default with `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, `init: true`, `tmpfs: [/tmp]`, and a named volume `vibemux_data:/data`.

---

## Workspace Layout

| Path | Role |
| --- | --- |
| `spec/` | Quint specifications and Dafny 4.11 `.proof.dfy` proofs (138/138 obligations) |
| `packages/core/` | `@vibemux/core` — verified Effect 4 state machines, `OSC 7501` parser, rate-limit detector, secret scrubber, SHA-256 |
| `packages/daemon/` | `@vibemux/daemon` — zero-`node-gyp` PTY multiplexer, SQLite WAL + FTS5 store, git worktree manager, loopback-guarded HTTP/SSE + MCP server |
| `packages/cli/` | `@repo/cli` (`vibemux`) — scriptable `--json` CLI, daemon supervisor, and `mcp serve` stdio bridge |
| `apps/app/` | `@repo/app` — live desktop & mobile PWA Control Plane over `/api/snapshot` and SSE |
| `skills/vibemux/SKILL.md` | Agent skill instructing Antigravity, Claude Code, Codex, and AlphaPhone how to operate `vibemux` |

## License

[MIT](LICENSE)
