import {
  installAntigravitySidecarManifest,
  resolveDefaultAntigravityBridgeSocketPath,
  startAntigravitySidecarBridgeServer,
} from "@vibemux/daemon";
import { defineCommand } from "../runner.ts";

export const antigravitySidecarCommand = defineCommand({
  name: "antigravity-sidecar",
  summary: "Serve the local 0600 Unix-socket Antigravity bridge or install its sidecar manifest",
  usage: "pnpm cli antigravity-sidecar [--serve] [--socket <path>] [--install-manifest] [--command <bin>]",
  flags: {
    serve: { kind: "boolean", description: "Serve the local Unix domain socket bridge inside an Antigravity sidecar" },
    socket: { kind: "string", description: "Override Unix socket path (default ~/.vibemux/antigravity-bridge.sock)" },
    "install-manifest": {
      kind: "boolean",
      description: "Write ~/.gemini/config/sidecars/vibemux-bridge/sidecar.json without mutating config.json",
    },
    command: { kind: "string", description: "Command binary recorded in sidecar.json (default vibemux)" },
    home: { kind: "string", description: "Override home directory for manifest/socket resolution" },
  },
  run: async ({ flags }, ctx) => {
    const wantsInstall = Boolean(flags["install-manifest"]);
    const wantsServe = Boolean(flags.serve);
    const homeDir = flags.home?.trim() || undefined;
    const socketPath = flags.socket?.trim() || undefined;

    if (wantsInstall) {
      const installed = installAntigravitySidecarManifest({
        ...(homeDir !== undefined ? { homeDir } : {}),
        ...(flags.command?.trim() ? { command: flags.command.trim() } : {}),
        ...(socketPath !== undefined ? { socketPath } : {}),
      });
      return {
        ok: true,
        lines: [
          `Installed Antigravity sidecar manifest at ${installed.manifestPath} (enable "vibemux-bridge" in ~/.gemini/config/config.json to activate).`,
        ],
        data: {
          manifestPath: installed.manifestPath,
          manifest: installed.manifest,
          configMutated: false,
        },
      };
    }

    if (!wantsServe) {
      return {
        ok: false,
        message: "Pass --serve to run the Antigravity sidecar bridge or --install-manifest to write sidecar.json",
        exitCode: 2,
      };
    }

    const resolvedSocket = socketPath ?? resolveDefaultAntigravityBridgeSocketPath(homeDir);
    let running;
    try {
      running = await startAntigravitySidecarBridgeServer({
        socketPath: resolvedSocket,
        ...(homeDir !== undefined ? { homeDir } : {}),
      });
    } catch (error: unknown) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
        exitCode: 1,
      };
    }

    if (!ctx.json) {
      ctx.io.writeOut(
        `[vibemux] Antigravity sidecar bridge listening on ${running.socketPath} (LS host: ${running.lsHost})\n`,
      );
    }

    await new Promise<void>((resolveStop) => {
      const onSignal = (): void => {
        process.off("SIGINT", onSignal);
        process.off("SIGTERM", onSignal);
        resolveStop();
      };
      process.once("SIGINT", onSignal);
      process.once("SIGTERM", onSignal);
    });

    await running.close();
    return {
      ok: true,
      data: {
        socketPath: running.socketPath,
        lsHost: running.lsHost,
        stopped: true,
      },
    };
  },
});
