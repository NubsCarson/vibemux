import { buildServiceUnit, type ServiceUnitTarget } from "@vibemux/daemon";
import { DEFAULT_DAEMON_PORT, daemonErrorResult, parseIntegerFlag } from "../client.ts";
import { defineCommand } from "../runner.ts";

export const serviceCommand = defineCommand({
  name: "service",
  summary: "Print ready-to-install systemd user unit or macOS launchd plist files for vibemux daemon",
  usage: "pnpm cli service print [--systemd|--launchd] [--host 127.0.0.1] [--port 4390] [--json]",
  flags: {
    systemd: { kind: "boolean", description: "Print a Linux / Raspberry Pi systemd user unit (vibemux.service)" },
    launchd: { kind: "boolean", description: "Print a macOS LaunchAgent plist (dev.vibemux.daemon.plist)" },
    host: { kind: "string", description: "Daemon listen host (default 127.0.0.1)" },
    port: { kind: "string", description: "Daemon listen port (default 4390)" },
  },
  run: ({ flags, positionals }) => {
    const subcommand = positionals[0] ?? "print";
    if (subcommand !== "print") {
      return {
        ok: false,
        message: `Unknown service subcommand "${subcommand}". Expected print.`,
        exitCode: 2,
      };
    }
    if (flags.systemd && flags.launchd) {
      return {
        ok: false,
        message: "Pass only one of --systemd or --launchd.",
        exitCode: 2,
      };
    }
    const parsedPort = parseIntegerFlag(flags.port, "port", DEFAULT_DAEMON_PORT, 1, 65535);
    if (!parsedPort.ok) {
      return { ok: false, message: parsedPort.message, exitCode: 2 };
    }
    const target: ServiceUnitTarget = flags.systemd
      ? "systemd"
      : flags.launchd
        ? "launchd"
        : process.platform === "darwin"
          ? "launchd"
          : "systemd";
    try {
      const unit = buildServiceUnit(target, {
        ...(flags.host !== undefined ? { host: flags.host } : {}),
        port: parsedPort.value,
      });
      return {
        ok: true,
        data: unit,
        lines: unit.content.split("\n"),
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});
