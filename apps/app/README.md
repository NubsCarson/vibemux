# @repo/app — vibemux Web & Mobile PWA Control Plane

Responsive desktop and mobile Progressive Web App Control Plane for `vibemux`, wired to the formally verified `UiNav` machine in [`spec/app/index.md`](../../spec/app/index.md) and live `vibemuxd` HTTP + fetch-SSE endpoints (`/api/snapshot`, `/api/events`, `/api/sessions/:id/stream`).

Zero fake fallback data: when `vibemuxd` is offline, every panel shows an honest offline state with `vibemux daemon start` and a retry control.

| Piece | Responsibility |
| --- | --- |
| `src/App.tsx` & `src/main.tsx` | Responsive shell (desktop header + safe-area mobile bottom tab bar), `ErrorBoundary`, lazy panel loading, `UiNav` navigation over `gen/app.react.ts` |
| `src/controlPlaneStore.ts` | `useSyncExternalStore` external store using `fetch()` SSE with `Authorization: Bearer` headers, monotonic sequence guards, refresh coalescing, `#pair=` redemption |
| `src/types.ts` & `src/ansi.ts` | Boundary JSON parsers reusing `@vibemux/core` helpers, strict `qrSvg` validator, worktree invariant predicates, and semantic-token ANSI SGR renderer |
| `src/components/PanelWorkspace.tsx` | Frosted 44px hairline header (`Clean` \| `Raw` toggle), live ANSI stream, floating Liquid Glass composer capsule with target selector & steer toggle, queued prompt strip, Web Speech dictation, lazy Diff & Checkpoints split |
| `src/components/PanelQuotas.tsx` | Official CLI (`claude`, `codex`, `agy`) 5-hour & weekly quota meters, profile registration, cross-provider failover policy, rate-limit simulation |
| `src/components/PanelWorktrees.tsx` | Real free-disk & budget meters, global worktree scanner, verify / merge / backup / zero-data-loss prune controls |
| `src/components/PanelMesh.tsx` | Mesh nodes (`allow: *`, explicit allowlists, deny-by-default), cross-agent dispatch, human approval queue, MCP attachments (`nubstack`, `smthrs`, `bluebox`, `custom`), audit log |
| `src/components/PairMobileDialog.tsx` | Lazy-loaded `@repo/ui` `Dialog` displaying Tailscale/LAN pairing QR (`data:image/svg+xml`) and copyable `#pair=` link |
| `vite.config.ts` & `public/_headers` | Loopback/Origin-guarded dev proxy to `vibemuxd` and Cloudflare Static Assets security headers (`CSP`, `nosniff`, `DENY`, `no-referrer`) |
| `test/` & `deploy/worker.test.ts` | VibeLang unit test, Playwright Chromium browser journeys, Bombadil properties (`activePanelStaysValid`, `noHorizontalOverflow`), offline `workerd` deploy test |

| Command | Does |
| --- | --- |
| `pnpm --filter @repo/app dev` | Runs Vite dev server with loopback-guarded proxy to `127.0.0.1:${VIBEMUX_PORT:-4390}` |
| `pnpm --filter @repo/app build` | Production code-split bundle into `dist/` |
| `pnpm --filter @repo/app typecheck` | Checks `apps/app` + `deploy/tsconfig.json` (including root `alchemy.run.ts`) |
| `pnpm --filter @repo/app test` | Node VibeLang unit suite |
| `pnpm --filter @repo/app test:browser` | Headless Chromium Playwright journeys |
| `pnpm --filter @repo/app test:deploy` | Offline Cloudflare `workerd` verification of built `dist/` and `_headers` |
