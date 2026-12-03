# `@repo/app` — vibemux Web Studio & Mobile PWA

Frosted-glass Liquid Glass web fallback and mobile Progressive Web App Control Plane for `vibemux` (complementing the native macOS 26 Tahoe & iOS 26 apps in [`apps/apple/`](../apple/)). Wired to the formally verified `UiNav` machine ([`spec/app/index.md`](../../spec/app/index.md), `4/4` Dafny obligations) and live `vibemuxd` HTTP + fetch-SSE endpoints (`/api/snapshot`, `/api/events`, `/api/sessions/:id/stream`) targeting port **`:4390`** by default (`VIBEMUX_PORT`, coexisting cleanly with Bluebox `:4290` and Nubstack `:4180`).

Zero fake fallback data: when `vibemuxd` is offline on `:4390`, every panel renders an honest offline state (`vibemux daemon start`) with a manual retry control.

## Architecture

| Piece | Responsibility |
| --- | --- |
| `src/App.tsx` & `src/main.tsx` | Responsive shell (frosted sidebar on desktop, safe-area bottom tab bar on mobile), `ErrorBoundary`, lazy panel loading, `⌘K`/`Ctrl+K` Command Palette, `⌘D`/`Ctrl+D` Diff Inspector, and `UiNav` navigation over `gen/app.react.ts` |
| `src/controlPlaneStore.ts` | `useSyncExternalStore` external store using `fetch()` SSE with `Authorization: Bearer` headers (no query-string tokens), monotonic sequence guards, refresh coalescing, and `#pair=` fragment redemption |
| `src/types.ts` & `src/ansi.ts` | Boundary JSON parsers reusing `@vibemux/core` helpers, strict `qrSvg` validator, `filterCleanAnsiLines()` clean-mode output filter, and semantic-token ANSI SGR renderer |
| `src/components/StudioSidebar.tsx` | Frosted-glass project/session sidebar with whisper-quiet footer utility rows (`Quotas`, `Worktrees`, `Mesh`) and inline quota progress bar |
| `src/components/PanelWorkspace.tsx` & `TerminalPane.tsx` | Frosted 44px hairline header (`Clean` \| `Raw` \| `Terminal` toggle), live ANSI terminal stream, floating Liquid Glass composer capsule (target selector, Bluebox voice dictation & Live Voice via `src/voiceClient.ts`, `Steer` toggle, `Send`), conditional queued prompt strip, and `DiffCheckpointsDrawer.tsx` split inspector |
| `src/components/PanelQuotas.tsx` | Official CLI (`claude`, `codex`, `agy`) 5-hour & weekly quota meters, profile registration, cross-provider failover policy, and rate-limit simulation |
| `src/components/PanelWorktrees.tsx` | Real free-disk & budget meters, global worktree scanner, preset verification (`quick \| check \| ios \| android \| browser`), test-gated merge, attic backup, and zero-data-loss prune controls |
| `src/components/PanelMesh.tsx` | Mesh nodes (deny-by-default capability allowlists), cross-agent dispatch, human-only approval queue, MCP attachments (`nubstack`, `smthrs`, `bluebox`, `custom`), and append-only audit log |
| `src/components/PairMobileDialog.tsx` & `CommandPaletteDialog.tsx` | Lazy-loaded `@repo/ui` dialogs for auto-detected Tailscale/LAN QR pairing (`#pair=` fragment) and `⌘K` SQLite FTS5 transcript search / quick actions |
| `vite.config.ts` & `public/_headers` | Loopback/Origin-guarded Vite dev proxy to `127.0.0.1:${VIBEMUX_PORT:-4390}` and Cloudflare Static Assets security headers (`CSP`, `nosniff`, `DENY`, `no-referrer`) |
| `test/` & `deploy/worker.test.ts` | VibeLang unit suite, Playwright Chromium desktop/mobile browser journeys (`test/app.browser.test.tsx`), Bombadil exploration (`test/bombadil.ts`), and offline Cloudflare `workerd` deploy test |

## Local Development, Tests & Cloudflare Deploy (`workerd` + Alchemy)

| Command | Does |
| --- | --- |
| `pnpm --filter @repo/app dev` | Runs Vite dev server with loopback-guarded proxy to `127.0.0.1:${VIBEMUX_PORT:-4390}` |
| `pnpm --filter @repo/app build` | Builds the code-split production bundle into `apps/app/dist/` (also served directly by `vibemux daemon start`) |
| `pnpm --filter @repo/app typecheck` | Typechecks `apps/app` + `deploy/tsconfig.json` (including root [`alchemy.run.ts`](../../alchemy.run.ts)) |
| `pnpm --filter @repo/app test` | Runs the Node VibeLang unit suite |
| `pnpm --filter @repo/app test:browser` | Runs headless Chromium Playwright desktop & mobile journeys |
| `pnpm --filter @repo/app test:deploy` | Verifies built `dist/`, SPA fallback, manifest, icon, and `public/_headers` inside local Cloudflare `workerd` |
| `pnpm lint:js` / `pnpm lint:css` | Runs zero-warning ESLint (`--max-warnings 0`) and Stylelint checks |
| `pnpm cli device` | Serves `apps/app` over local Wi-Fi with hot reload and prints a scannable mobile QR code |
| `pnpm deploy:plan` | Runs `alchemy plan` against [`alchemy.run.ts`](../../alchemy.run.ts) without mutating cloud resources |
| `pnpm deploy` | Deploys `apps/app` static assets to Cloudflare Workers via Alchemy (`--stage`, `--verify`, `--destroy` supported) |
