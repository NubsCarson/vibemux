import fs from "node:fs";
import path from "node:path";
import { DEFAULT_INIT_LUA_TEMPLATE, type VibemuxConfigResponse } from "@vibemux/daemon";
import {
  daemonErrorResult,
  daemonRequest,
  lstatIfPresent,
  parseBooleanFlagValue,
  parseHttpUrl,
  resolveDaemonUrl,
} from "../client.ts";
import { defineCommand } from "../runner.ts";

const MAX_LUA_FILE_BYTES = 128 * 1024;

function readRegularLuaFile(filePath: string): string {
  const resolved = path.resolve(filePath);
  const stat = lstatIfPresent(resolved);
  if (!stat) {
    throw new Error(`Lua config file not found: ${resolved}`);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Refusing symlink or non-regular Lua config file: ${resolved}`);
  }
  if (stat.size > MAX_LUA_FILE_BYTES) {
    throw new Error(`Lua config file exceeds ${String(MAX_LUA_FILE_BYTES)} bytes.`);
  }
  const fd = fs.openSync(resolved, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const fdStat = fs.fstatSync(fd);
    if (!fdStat.isFile() || fdStat.size > MAX_LUA_FILE_BYTES) {
      throw new Error(`Lua config file failed regular-file or size validation: ${resolved}`);
    }
    return fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}

function formatConfigLines(res: VibemuxConfigResponse): readonly string[] {
  const { config } = res;
  const lines: string[] = [
    `config.json: ${res.configJsonPath}`,
    `init.lua: ${res.initLuaPath} (${res.initLuaPresent ? "present" : "not created"})`,
    `terminal: defaultMode=${config.terminal.defaultMode}${config.terminal.fontSize !== undefined ? ` fontSize=${String(config.terminal.fontSize)}` : ""}`,
    `notifications: webhookUrl=${config.notifications.webhookUrl ?? "(unset)"} bearer=${config.notifications.webhookBearer ?? "(unset)"} onBlocked=${String(config.notifications.onBlocked)} onApproval=${String(config.notifications.onApproval)} onDone=${String(config.notifications.onDone)}`,
    `hooks: ${String(config.hooks.length)}  keybindings: ${String(Object.keys(config.keybindings).length)}`,
  ];
  return lines;
}

export const configCommand = defineCommand({
  name: "config",
  summary: "Inspect or update ~/.vibemux/config.json, ~/.vibemux/init.lua, and push webhook settings",
  usage:
    "pnpm cli config <show | set-webhook <url> [--bearer <tok>] [--on-blocked true|false] [--on-approval true|false] [--on-done true|false] | init-lua [--file <path>] [--force]> [--url <url>] [--json]",
  flags: {
    bearer: { kind: "string", description: "Optional Bearer token for webhook notifications" },
    "on-blocked": { kind: "string", description: "Notify on OSC 7501 blocked (true|false)" },
    "on-approval": { kind: "string", description: "Notify on pending bridge approval (true|false)" },
    "on-done": { kind: "string", description: "Notify when a session finishes (true|false)" },
    clear: { kind: "boolean", description: "Clear the configured notification webhook URL" },
    file: { kind: "string", description: "Path to a declarative init.lua file to load and validate" },
    force: { kind: "boolean", description: "Overwrite existing init.lua with the starter template" },
    url: { kind: "string", description: "Explicit daemon base URL" },
    token: { kind: "string", description: "Explicit Bearer token override" },
  },
  run: async ({ flags, positionals }) => {
    const subcommand = positionals[0]?.trim().toLowerCase() ?? "show";
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });

      if (subcommand === "show") {
        const res = await daemonRequest<VibemuxConfigResponse>("GET", "/api/config", {
          baseUrl,
          token: flags.token,
        });
        return {
          ok: true,
          data: res,
          lines: formatConfigLines(res),
        };
      }

      if (subcommand === "set-webhook") {
        const notifications: Record<string, unknown> = {};
        if (flags.clear) {
          notifications.webhookUrl = "";
        } else {
          const rawUrl = positionals[1]?.trim() ?? "";
          if (rawUrl.length === 0) {
            return {
              ok: false,
              message: "Usage: pnpm cli config set-webhook <http(s)://...> [--bearer <tok>] [--on-blocked true|false] [--on-approval true|false] [--on-done true|false]",
              exitCode: 2,
            };
          }
          const checked = parseHttpUrl(rawUrl, "webhook URL", { allowPath: true, allowQuery: true });
          if (!checked.ok) {
            return { ok: false, message: checked.message, exitCode: 2 };
          }
          notifications.webhookUrl = checked.url;
        }
        if (flags.bearer !== undefined) {
          notifications.webhookBearer = flags.bearer;
        }
        if (flags["on-blocked"] !== undefined) {
          const parsed = parseBooleanFlagValue(flags["on-blocked"], "on-blocked");
          if (!parsed.ok) return { ok: false, message: parsed.message, exitCode: 2 };
          notifications.onBlocked = parsed.value;
        }
        if (flags["on-approval"] !== undefined) {
          const parsed = parseBooleanFlagValue(flags["on-approval"], "on-approval");
          if (!parsed.ok) return { ok: false, message: parsed.message, exitCode: 2 };
          notifications.onApproval = parsed.value;
        }
        if (flags["on-done"] !== undefined) {
          const parsed = parseBooleanFlagValue(flags["on-done"], "on-done");
          if (!parsed.ok) return { ok: false, message: parsed.message, exitCode: 2 };
          notifications.onDone = parsed.value;
        }
        const res = await daemonRequest<VibemuxConfigResponse>("PUT", "/api/config", {
          baseUrl,
          token: flags.token,
          body: { notifications },
        });
        return {
          ok: true,
          data: res,
          lines: [
            res.config.notifications.webhookUrl
              ? `Updated notification webhook: ${res.config.notifications.webhookUrl}`
              : "Cleared notification webhook URL.",
            ...formatConfigLines(res),
          ],
        };
      }

      if (subcommand === "init-lua") {
        if (flags.file !== undefined) {
          const luaText = readRegularLuaFile(flags.file);
          const res = await daemonRequest<VibemuxConfigResponse>("PUT", "/api/config", {
            baseUrl,
            token: flags.token,
            body: { initLuaRaw: luaText },
          });
          return {
            ok: true,
            data: res,
            lines: [`Saved validated init.lua to ${res.initLuaPath}`],
          };
        }

        const current = await daemonRequest<VibemuxConfigResponse>("GET", "/api/config", {
          baseUrl,
          token: flags.token,
        });
        if (current.initLuaPresent && !flags.force) {
          return {
            ok: true,
            data: current,
            lines: [
              `init.lua already exists at ${current.initLuaPath} (pass --force to overwrite with starter template):`,
              ...(current.initLuaRaw ? [current.initLuaRaw.trimEnd()] : []),
            ],
          };
        }
        const written = await daemonRequest<VibemuxConfigResponse>("PUT", "/api/config", {
          baseUrl,
          token: flags.token,
          body: { initLuaRaw: DEFAULT_INIT_LUA_TEMPLATE },
        });
        return {
          ok: true,
          data: written,
          lines: [`Wrote starter init.lua to ${written.initLuaPath}`],
        };
      }

      return {
        ok: false,
        message: `Unknown config subcommand "${subcommand}". Expected show, set-webhook, or init-lua.`,
        exitCode: 2,
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});
