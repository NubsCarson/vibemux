import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  openVibemuxDaemon,
  serveMcpStdio,
  validateRemoteScreenUrl,
  type BridgeTaskRecord,
  type ControlPlaneSnapshot,
  type McpAttachmentRecord,
  type NodeBootstrapScriptResponse,
  type NodePingResponse,
  type NodeRecord,
  type NodeScreenResponse,
  type PairPeerResponse,
  type PairingCreateResult,
  type ProjectRecord,
  type RemoteReadinessStatus,
  type SessionRecord,
  type SshHostRecord,
} from "@vibemux/daemon";
import {
  assertContainedPath,
  daemonErrorResult,
  daemonRequest,
  defaultDataDir,
  lstatIfPresent,
  parseBooleanFlagValue,
  parseCsvList,
  resolveDaemonUrl,
} from "../client.ts";
import { defineCommand, type CommandResult } from "../runner.ts";

const SKILL_TARGET_DIRS: Readonly<Record<"claude" | "codex" | "agents", string>> = {
  claude: ".claude",
  codex: ".codex",
  agents: ".agents",
};

type SkillTargetName = keyof typeof SKILL_TARGET_DIRS;

function formatNodes(nodes: readonly NodeRecord[], tasks: readonly BridgeTaskRecord[]): readonly string[] {
  const lines: string[] = [];
  if (nodes.length === 0) {
    lines.push("No mesh nodes registered.");
  } else {
    for (const node of nodes) {
      const screenPart = node.vncUrl ? `  screen=${node.vncUrl}` : "";
      lines.push(
        `node ${node.id}  name="${node.name}"  kind=${node.kind}  online=${String(node.online)}  endpoint=${node.endpoint || "-"}${screenPart}`,
      );
    }
  }
  const pending = tasks.filter((task) => task.status === "pending_approval");
  if (pending.length > 0) {
    lines.push("Pending approvals:");
    for (const task of pending) {
      lines.push(`  ${task.id}  ${task.sourceHarness} -> ${task.targetHarness}@${task.targetNodeId}: ${task.prompt}`);
    }
  }
  return lines;
}

function parseSkillTargets(
  raw: string | undefined,
): { readonly ok: true; readonly targets: readonly SkillTargetName[] } | { readonly ok: false; readonly message: string } {
  const tokens = parseCsvList(raw);
  if (tokens === undefined) {
    return { ok: true, targets: ["claude", "codex", "agents"] };
  }
  const seen = new Set<SkillTargetName>();
  const parsed: SkillTargetName[] = [];
  for (const token of tokens) {
    const lowered = token.toLowerCase();
    if (lowered !== "claude" && lowered !== "codex" && lowered !== "agents") {
      return {
        ok: false,
        message: `Invalid --targets entry "${lowered}". Expected comma-separated values from: claude, codex, agents.`,
      };
    }
    if (!seen.has(lowered)) {
      seen.add(lowered);
      parsed.push(lowered);
    }
  }
  if (parsed.length === 0) {
    return { ok: false, message: "Flag --targets requires at least one target: claude, codex, or agents." };
  }
  return { ok: true, targets: parsed };
}

function assertSafeSkillInstallTarget(canonicalHome: string, target: SkillTargetName): string {
  const segments = [SKILL_TARGET_DIRS[target], "skills", "vibemux", "SKILL.md"];
  let cursor = canonicalHome;
  for (const seg of segments) {
    cursor = path.join(cursor, seg);
    const stat = lstatIfPresent(cursor);
    if (stat?.isSymbolicLink()) {
      throw new Error(`Refusing symlink in skill setup path: ${cursor}`);
    }
  }
  return assertContainedPath(cursor, canonicalHome, `skill target "${target}"`);
}

async function runMcpStdioServer(dataDir: string): Promise<void> {
  const daemon = await openVibemuxDaemon({ dataDir });
  const stdio = serveMcpStdio(daemon, process.stdin, process.stdout);
  await new Promise<void>((resolveDone) => {
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      process.off("SIGINT", finish);
      process.off("SIGTERM", finish);
      process.stdin.off("end", finish);
      process.stdin.off("close", finish);
      resolveDone();
    };
    process.on("SIGINT", finish);
    process.on("SIGTERM", finish);
    process.stdin.once("end", finish);
    process.stdin.once("close", finish);
    if (process.stdin.readableEnded || process.stdin.destroyed) {
      finish();
    }
  });
  await stdio.whenIdle();
  stdio.close();
  await daemon.shutdown();
}

export const askCommand = defineCommand({
  name: "ask",
  summary: "Dispatch an Any-Agent-Through-Any-Agent prompt to a harness, session, or mesh node",
  usage: "pnpm cli ask <prompt...> [--target claude|codex|agy|opencode|<node>] [--project <id>] [--session <id>] [--approval] [--json]",
  flags: {
    target: { kind: "string", short: "t", description: "Target harness (claude|codex|agy|opencode) or mesh node ID/name" },
    project: { kind: "string", short: "p", description: "Route through an active session in this project" },
    session: { kind: "string", short: "s", description: "Explicit session ID to send the prompt to" },
    harness: { kind: "string", description: "Target harness when --target names a mesh node (default claude)" },
    from: { kind: "string", description: "Source agent label (default cli)" },
    approval: { kind: "boolean", description: "Require explicit human approval before dispatching bridge task" },
    "idempotency-key": { kind: "string", description: "Idempotency key to prevent duplicate bridge execution" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const prompt = positionals.join(" ").trim();
    if (prompt.length === 0) {
      return {
        ok: false,
        message: "Usage: pnpm cli ask <prompt...> [--target claude|codex|agy|opencode|<node>] [--project <id>]",
        exitCode: 2,
      };
    }
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const snapshot = await daemonRequest<ControlPlaneSnapshot>("GET", "/api/snapshot", { baseUrl });
      const rawTarget = flags.target?.trim();
      const targetLower = rawTarget?.toLowerCase();

      if (flags.session) {
        const text = rawTarget ? `@${rawTarget} ${prompt}` : prompt;
        const sent = await daemonRequest<{
          readonly sent: boolean;
          readonly routedToSessionId?: string;
          readonly dispatchedTask?: BridgeTaskRecord;
        }>("POST", `/api/sessions/${encodeURIComponent(flags.session)}/send`, {
          baseUrl,
          body: { text, submit: true, fromAgent: flags.from ?? "cli" },
        });
        return {
          ok: true,
          data: { mode: "session", sessionId: sent.routedToSessionId ?? flags.session, ...sent },
          lines: [
            sent.dispatchedTask
              ? `Dispatched bridge task ${sent.dispatchedTask.id} -> ${sent.dispatchedTask.targetNodeId} (${sent.dispatchedTask.status})`
              : `Sent prompt to session ${sent.routedToSessionId ?? flags.session}`,
          ],
        };
      }

      const matchedNode = targetLower
        ? snapshot.nodes.find((node) => node.id.toLowerCase() === targetLower || node.name.toLowerCase() === targetLower)
        : undefined;

      if (matchedNode || flags.approval || !flags.project) {
        const localNodeId = snapshot.nodes.find((n) => n.id === "local")?.id ?? snapshot.nodes[0]?.id ?? "local";
        const targetNodeId = matchedNode ? matchedNode.id : localNodeId;
        const targetHarness = matchedNode ? flags.harness ?? "claude" : rawTarget ?? flags.harness ?? "claude";
        const dispatched = await daemonRequest<{ readonly task: BridgeTaskRecord }>("POST", "/api/bridge/dispatch", {
          baseUrl,
          body: {
            idempotencyKey: flags["idempotency-key"],
            sourceHarness: flags.from ?? "cli",
            targetNodeId,
            targetHarness,
            prompt,
            requiresApproval: flags.approval,
          },
        });
        const t = dispatched.task;
        return {
          ok: true,
          data: { mode: "bridge", task: t },
          lines: [
            `Bridge task ${t.id} (${t.status}): ${t.sourceHarness} -> ${t.targetHarness}@${t.targetNodeId}${t.response ? ` | ${t.response}` : ""}`,
          ],
        };
      }

      const projectSession = snapshot.sessions.find((s) => !s.archived && s.projectId === flags.project);
      if (!projectSession) {
        return {
          ok: false,
          message: `No active session found for project "${flags.project}".`,
          exitCode: 1,
        };
      }
      const text = rawTarget ? `@${rawTarget} ${prompt}` : prompt;
      const sent = await daemonRequest<{
        readonly sent: boolean;
        readonly routedToSessionId?: string;
        readonly dispatchedTask?: BridgeTaskRecord;
      }>("POST", `/api/sessions/${encodeURIComponent(projectSession.id)}/send`, {
        baseUrl,
        body: { text, submit: true, fromAgent: flags.from ?? "cli" },
      });
      return {
        ok: true,
        data: { mode: "session", sessionId: sent.routedToSessionId ?? projectSession.id, ...sent },
        lines: [
          sent.dispatchedTask
            ? `Dispatched bridge task ${sent.dispatchedTask.id} -> ${sent.dispatchedTask.targetNodeId} (${sent.dispatchedTask.status})`
            : `Routed prompt to session ${sent.routedToSessionId ?? projectSession.id}`,
        ],
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

async function runNodeScreenSubcommand(
  baseUrl: string,
  positionals: readonly string[],
  options: { readonly preferHttps?: boolean },
): Promise<CommandResult> {
  const nodeId = positionals[1]?.trim() ?? "";
  const rawTarget = positionals[2]?.trim() ?? "";
  if (nodeId.length === 0) {
    return {
      ok: false,
      message: "Usage: pnpm cli node screen <nodeId> [<vncUrl|auto|clear>] [--https] [--json]",
      exitCode: 2,
    };
  }
  if (rawTarget.length === 0) {
    const [snapshot, remoteStatus] = await Promise.all([
      daemonRequest<ControlPlaneSnapshot>("GET", "/api/snapshot", { baseUrl }),
      daemonRequest<RemoteReadinessStatus>("GET", "/api/remote/status", { baseUrl }).catch(() => null),
    ]);
    const node = snapshot.nodes.find((item) => item.id === nodeId);
    if (!node) {
      return {
        ok: false,
        message: `Node "${nodeId}" not found`,
        data: { status: 404, code: "NOT_FOUND" },
        exitCode: 1,
      };
    }
    const suggestedVnc = remoteStatus?.screenSharing.tailscaleVncUrl ?? remoteStatus?.screenSharing.magicDnsVncUrl ?? null;
    const suggestedHttps = remoteStatus?.novnc.tailscaleHttpsUrl ?? null;
    return {
      ok: true,
      data: {
        ok: true,
        nodeId: node.id,
        vncUrl: node.vncUrl ?? null,
        suggestedTailscaleVncUrl: suggestedVnc,
        suggestedNoVncHttpsUrl: suggestedHttps,
      },
      lines: [
        `node ${node.id} screen: ${node.vncUrl ?? "(not set)"}`,
        ...(suggestedVnc ? [`  suggested vnc:   ${suggestedVnc}`] : []),
        ...(suggestedHttps ? [`  suggested novnc: ${suggestedHttps}`] : []),
      ],
    };
  }
  const lowered = rawTarget.toLowerCase();
  let vncUrl: string | null;
  if (lowered === "clear" || lowered === "none") {
    vncUrl = null;
  } else if (lowered === "auto") {
    const remoteStatus = await daemonRequest<RemoteReadinessStatus>("GET", "/api/remote/status", { baseUrl });
    const candidate = options.preferHttps
      ? remoteStatus.novnc.tailscaleHttpsUrl
      : (remoteStatus.screenSharing.tailscaleVncUrl ?? remoteStatus.screenSharing.magicDnsVncUrl);
    if (!candidate) {
      return {
        ok: false,
        message: options.preferHttps
          ? "No Tailscale MagicDNS hostname detected for HTTPS noVNC URL. Run 'vibemux remote screen-setup' for setup instructions."
          : "No active Tailscale IPv4 or MagicDNS address detected. Connect Tailscale or run 'vibemux remote screen-setup'.",
        data: { code: "TAILSCALE_NOT_READY" },
        exitCode: 1,
      };
    }
    vncUrl = candidate;
  } else {
    const checked = validateRemoteScreenUrl(rawTarget);
    if (!checked.ok) {
      return {
        ok: false,
        message: checked.message,
        data: { status: 400, code: checked.code },
        exitCode: 1,
      };
    }
    vncUrl = checked.url;
  }
  const response = await daemonRequest<NodeScreenResponse>("PUT", `/api/nodes/${encodeURIComponent(nodeId)}/screen`, {
    baseUrl,
    body: { vncUrl },
  });
  return {
    ok: true,
    data: response,
    lines: [
      response.vncUrl !== null
        ? `Updated screen URL for node ${response.nodeId}: ${response.vncUrl}`
        : `Cleared screen URL for node ${response.nodeId}`,
    ],
  };
}

export const nodeCommand = defineCommand({
  name: "node",
  summary: "Manage mesh nodes, peer pairing, live health pings, screen/VNC URLs, setup scripts, SSH hosts, policies, and approvals",
  usage:
    "pnpm cli node <add --id <id> --name <name> [--kind Mac|WindowsGpu|LinuxVps|RaspberryPi|DockerSwarm] [--endpoint <url>] [--capabilities <csv>] | pair-peer <pairingUrl> [--id <id>] [--name <label>] [--kind <kind>] | ping [nodeId] | bootstrap <host> [--kind LinuxVps|RaspberryPi|Mac] | screen <nodeId> [<vncUrl|auto|clear>] [--https] | policy <nodeId> [--online true|false] [--capabilities <csv>] | ls | ssh-hosts | ssh <host> [--project <id>] [--command <cmd>] | approve <taskId> | reject <taskId>> [--json]",
  flags: {
    id: { kind: "string", description: "Unique mesh node ID" },
    name: { kind: "string", description: "Human-readable node label" },
    kind: { kind: "string", description: "Node kind (Mac|WindowsGpu|LinuxVps|RaspberryPi|DockerSwarm)" },
    endpoint: { kind: "string", description: "Node control plane URL or ssh://<alias> endpoint" },
    capabilities: { kind: "string", description: "Comma-separated allowed capabilities (e.g. claude,codex)" },
    online: { kind: "string", description: "Set node online status in policy subcommand (true|false)" },
    https: { kind: "boolean", description: "Prefer Tailscale Serve HTTPS noVNC URL when using node screen <nodeId> auto" },
    project: { kind: "string", short: "p", description: "Target project ID for node ssh session" },
    command: { kind: "string", short: "c", description: "Optional remote command to run in node ssh session" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const subcommand = positionals[0] ?? "ls";
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      if (subcommand === "ls") {
        const snapshot = await daemonRequest<ControlPlaneSnapshot>("GET", "/api/snapshot", { baseUrl });
        return {
          ok: true,
          data: { nodes: snapshot.nodes, tasks: snapshot.tasks },
          lines: formatNodes(snapshot.nodes, snapshot.tasks),
        };
      }
      if (subcommand === "add") {
        const id = flags.id?.trim() ?? "";
        const name = flags.name?.trim() ?? "";
        if (id.length === 0 || name.length === 0) {
          return {
            ok: false,
            message:
              "Usage: pnpm cli node add --id <id> --name <name> [--kind Mac|WindowsGpu|LinuxVps|RaspberryPi|DockerSwarm] [--endpoint <url>] [--capabilities <csv>]",
            exitCode: 2,
          };
        }
        const capabilities = parseCsvList(flags.capabilities);
        const response = await daemonRequest<{ readonly node: NodeRecord }>("POST", "/api/nodes", {
          baseUrl,
          body: {
            id,
            name,
            kind: flags.kind,
            endpoint: flags.endpoint,
            capabilities,
            ...(capabilities !== undefined ? { allowedCapabilities: capabilities } : {}),
          },
        });
        const n = response.node;
        const capsNote = n.allowedCapabilities ? ` allowed=[${n.allowedCapabilities.join(",")}]` : "";
        return {
          ok: true,
          data: response,
          lines: [`Registered node ${n.id} (${n.name}, ${n.kind}) endpoint=${n.endpoint || "-"}${capsNote}`],
        };
      }
      if (subcommand === "pair-peer") {
        const pairingUrl = positionals[1]?.trim() ?? "";
        if (pairingUrl.length === 0) {
          return {
            ok: false,
            message:
              "Usage: pnpm cli node pair-peer <pairingUrl> [--id <id>] [--name <label>] [--kind Mac|WindowsGpu|LinuxVps|RaspberryPi|DockerSwarm] [--json]",
            exitCode: 2,
          };
        }
        const response = await daemonRequest<PairPeerResponse>("POST", "/api/nodes/pair-peer", {
          baseUrl,
          body: {
            pairingUrl,
            ...(flags.id ? { id: flags.id } : {}),
            ...(flags.name ? { name: flags.name } : {}),
            ...(flags.kind ? { kind: flags.kind } : {}),
          },
        });
        const n = response.node;
        return {
          ok: true,
          data: response,
          lines: [
            `Paired peer node ${n.id} (${n.name}, ${n.kind}) endpoint=${n.endpoint} hasToken=${String(Boolean(n.hasToken))}`,
          ],
        };
      }
      if (subcommand === "ping") {
        const nodeId = positionals[1]?.trim();
        const response = await daemonRequest<NodePingResponse>("POST", "/api/nodes/ping", {
          baseUrl,
          body: nodeId && nodeId.length > 0 ? { nodeId } : {},
        });
        const lines =
          response.results.length === 0
            ? ["No mesh nodes registered."]
            : response.results.map((item) => {
                const clis = item.detectedClis.length > 0 ? `  clis=[${item.detectedClis.join(",")}]` : "";
                const err = item.error ? `  error="${item.error}"` : "";
                return `ping ${item.nodeId}  reachable=${String(item.reachable)}  latency=${String(item.latencyMs)}ms${clis}${err}`;
              });
        return {
          ok: true,
          data: response,
          lines,
        };
      }
      if (subcommand === "bootstrap") {
        const host = positionals[1]?.trim() ?? "";
        if (host.length === 0) {
          return {
            ok: false,
            message: "Usage: pnpm cli node bootstrap <host> [--kind LinuxVps|RaspberryPi|Mac] [--json]",
            exitCode: 2,
          };
        }
        const query = new URLSearchParams({ host });
        if (flags.kind) {
          query.set("kind", flags.kind);
        }
        const response = await daemonRequest<NodeBootstrapScriptResponse>(
          "GET",
          `/api/nodes/bootstrap-script?${query.toString()}`,
          { baseUrl },
        );
        const lines = [
          `# Bootstrap preview for ${response.host} (${response.kind})`,
          `install: ${response.installCommand}`,
          `unit:    ${response.serviceFileName}`,
          "",
          ...response.serviceContent.split("\n"),
          "",
          ...response.notes.map((note) => `- ${note}`),
        ];
        return {
          ok: true,
          data: response,
          lines,
        };
      }
      if (subcommand === "screen") {
        return await runNodeScreenSubcommand(baseUrl, positionals, { preferHttps: flags.https === true });
      }
      if (subcommand === "policy") {
        const nodeId = positionals[1]?.trim() ?? "";
        if (nodeId.length === 0) {
          return {
            ok: false,
            message: "Usage: pnpm cli node policy <nodeId> [--online true|false] [--capabilities <csv>]",
            exitCode: 2,
          };
        }
        let online: boolean | undefined;
        if (flags.online !== undefined) {
          const parsedOnline = parseBooleanFlagValue(flags.online, "online");
          if (!parsedOnline.ok) return { ok: false, message: parsedOnline.message, exitCode: 2 };
          online = parsedOnline.value;
        }
        const resetUnrestricted = flags.capabilities?.trim() === "*";
        const allowedCapabilities = resetUnrestricted ? null : parseCsvList(flags.capabilities);
        const response = await daemonRequest<{ readonly node: NodeRecord }>(
          "POST",
          `/api/nodes/${encodeURIComponent(nodeId)}/policy`,
          {
            baseUrl,
            body: {
              ...(online !== undefined ? { online } : {}),
              ...(allowedCapabilities !== undefined ? { allowedCapabilities } : {}),
            },
          },
        );
        const n = response.node;
        return {
          ok: true,
          data: response,
          lines: [
            `Updated node ${n.id}: online=${String(n.online)} allowed=[${(n.allowedCapabilities ?? ["*"]).join(",")}]`,
          ],
        };
      }
      if (subcommand === "approve" || subcommand === "reject") {
        const taskId = positionals[1]?.trim() ?? "";
        if (taskId.length === 0) {
          return { ok: false, message: `Usage: pnpm cli node ${subcommand} <taskId>`, exitCode: 2 };
        }
        const response = await daemonRequest<{ readonly task: BridgeTaskRecord }>(
          "POST",
          `/api/bridge/tasks/${encodeURIComponent(taskId)}/${subcommand}`,
          { baseUrl, body: {} },
        );
        const t = response.task;
        return {
          ok: true,
          data: response,
          lines: [`Task ${t.id} ${t.status}${t.response ? `: ${t.response}` : ""}`],
        };
      }
      if (subcommand === "ssh-hosts") {
        const response = await daemonRequest<{ readonly ok: true; readonly hosts: readonly SshHostRecord[] }>(
          "GET",
          "/api/devices/ssh-hosts",
          { baseUrl },
        );
        const lines =
          response.hosts.length === 0
            ? ["No SSH hosts found in ~/.ssh/config."]
            : response.hosts.map((host) => {
                const target = `${host.user ? `${host.user}@` : ""}${host.hostname ?? host.alias}${host.port !== undefined ? `:${String(host.port)}` : ""}`;
                return `ssh ${host.alias}  target=${target}  endpoint=${host.endpoint}`;
              });
        return {
          ok: true,
          data: response,
          lines,
        };
      }
      if (subcommand === "ssh") {
        const host = positionals[1]?.trim() ?? "";
        if (host.length === 0) {
          return {
            ok: false,
            message: "Usage: pnpm cli node ssh <host> [--project <id>] [--command <cmd>] [--json]",
            exitCode: 2,
          };
        }
        const response = await daemonRequest<{
          readonly ok: true;
          readonly host: string;
          readonly session: SessionRecord;
          readonly project: ProjectRecord;
        }>("POST", "/api/devices/ssh-session", {
          baseUrl,
          body: {
            host,
            ...(flags.project ? { projectId: flags.project } : {}),
            ...(flags.command ? { command: flags.command } : {}),
          },
        });
        return {
          ok: true,
          data: response,
          lines: [
            `Opened SSH session ${response.session.id} to ${response.host} in project ${response.project.id}`,
          ],
        };
      }
      return {
        ok: false,
        message: `Unknown node subcommand "${subcommand}". Expected add, pair-peer, ping, bootstrap, screen, policy, ls, ssh-hosts, ssh, approve, or reject.`,
        exitCode: 2,
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const pairCommand = defineCommand({
  name: "pair",
  summary: "Generate a single-use Tailscale/LAN mobile QR pairing code and fragment URL",
  usage: "pnpm cli pair [--base-url <url>] [--url <daemonUrl>] [--json]",
  flags: {
    "base-url": { kind: "string", description: "Explicit public or Tailscale base URL to embed in the pairing link" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags }) => {
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const pairing = await daemonRequest<PairingCreateResult>("POST", "/api/pair/create", {
        baseUrl,
        body: flags["base-url"] ? { baseUrl: flags["base-url"] } : {},
      });
      const expiresIso = new Date(pairing.expiresAt).toISOString();
      const lines = [
        pairing.qrAscii,
        "",
        `network:  ${pairing.network.preferredKind} (${pairing.network.baseUrl})`,
        `pair url: ${pairing.fragmentUrl}`,
        `expires:  ${expiresIso} (single-use; secret stays in URL fragment)`,
      ];
      return { ok: true, data: pairing, lines };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const mcpCommand = defineCommand({
  name: "mcp",
  summary: "Serve vibemux over MCP stdio, attach external MCP servers, or manage centralized MCP auth proxy upstreams",
  usage: "pnpm cli mcp <serve [--data-dir ~/.vibemux] | attach --kind nubstack|smthrs|bluebox|custom --name <name> --transport stdio|http --target <cmdOrUrl> | up <ls|add|rm> | ls> [--json]",
  flags: {
    "data-dir": { kind: "string", description: "Data directory for local MCP stdio server (default ~/.vibemux)" },
    kind: { kind: "string", description: "Attachment kind (nubstack|smthrs|bluebox|custom)" },
    name: { kind: "string", description: "Attachment or upstream display name" },
    transport: { kind: "string", description: "MCP transport (stdio|http)" },
    target: { kind: "string", description: "Command (for stdio) or URL (for http/upstream)" },
    auth: { kind: "string", description: "Upstream auth type (none|bearer|oauth|header)" },
    "token-env": { kind: "string", description: "Environment variable name containing upstream bearer/API token" },
    "header-name": { kind: "string", description: "Custom auth header name when --auth header" },
    id: { kind: "string", description: "Explicit attachment ID override" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const subcommand = positionals[0] ?? "ls";
    if (subcommand === "serve") {
      const dataDir = flags["data-dir"] ? path.resolve(ctx.cwd, flags["data-dir"]) : defaultDataDir();
      await runMcpStdioServer(dataDir);
      return { ok: true, data: { stopped: true, dataDir } };
    }

    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      if (subcommand === "ls") {
        const snapshot = await daemonRequest<ControlPlaneSnapshot>("GET", "/api/snapshot", { baseUrl });
        const lines =
          snapshot.mcpAttachments.length === 0
            ? ["No MCP servers attached."]
            : snapshot.mcpAttachments.map(
                (item) => `${item.id}  kind=${item.kind}  transport=${item.transport}  status=${item.status}  ${item.commandOrUrl}`,
              );
        return { ok: true, data: { mcpAttachments: snapshot.mcpAttachments }, lines };
      }
      if (subcommand === "attach") {
        const name = flags.name?.trim() ?? "";
        const target = flags.target?.trim() ?? "";
        const kind = flags.kind?.trim() ?? "custom";
        const transport = flags.transport?.trim() ?? "stdio";
        if (name.length === 0 || target.length === 0) {
          return {
            ok: false,
            message:
              "Usage: pnpm cli mcp attach --kind nubstack|smthrs|bluebox|custom --name <name> --transport stdio|http --target <cmdOrUrl>",
            exitCode: 2,
          };
        }
        if (kind !== "nubstack" && kind !== "smthrs" && kind !== "bluebox" && kind !== "custom") {
          return {
            ok: false,
            message: `Invalid --kind "${kind}". Expected nubstack, smthrs, bluebox, or custom.`,
            exitCode: 2,
          };
        }
        if (transport !== "stdio" && transport !== "http") {
          return { ok: false, message: `Invalid --transport "${transport}". Expected stdio or http.`, exitCode: 2 };
        }
        const response = await daemonRequest<{ readonly attachment: McpAttachmentRecord }>(
          "POST",
          "/api/mcp/attachments",
          {
            baseUrl,
            body: {
              id: flags.id,
              kind,
              name,
              transport,
              commandOrUrl: target,
            },
          },
        );
        const a = response.attachment;
        return {
          ok: true,
          data: response,
          lines: [`Attached ${a.kind} MCP server ${a.name} (${a.transport}, status=${a.status}): ${a.commandOrUrl}`],
        };
      }
      if (subcommand === "up") {
        const upAction = positionals[1] ?? "ls";
        if (upAction === "ls") {
          const response = await daemonRequest<{
            readonly ok: true;
            readonly upstreams: readonly {
              readonly name: string;
              readonly targetUrl: string;
              readonly authType: string;
              readonly hasSecret: boolean;
              readonly proxyUrl: string;
              readonly enabled: boolean;
            }[];
          }>("GET", "/api/mcp/upstreams", { baseUrl });
          const lines =
            response.upstreams.length === 0
              ? ["No centralized MCP auth proxy upstreams registered."]
              : response.upstreams.map(
                  (u) =>
                    `${u.name}  auth=${u.authType}${u.hasSecret ? "(sealed)" : ""}  enabled=${String(u.enabled)}  proxy=${u.proxyUrl}  -> ${u.targetUrl}`,
                );
          return { ok: true, data: response, lines };
        }
        if (upAction === "add") {
          const name = flags.name?.trim() ?? "";
          const targetUrl = flags.target?.trim() ?? "";
          if (name.length === 0 || targetUrl.length === 0) {
            return {
              ok: false,
              message:
                "Usage: pnpm cli mcp up add --name <name> --target <url> [--auth none|bearer|oauth|header] [--token-env <ENV_VAR>] [--header-name <Header>]",
              exitCode: 2,
            };
          }
          const tokenEnvName = flags["token-env"]?.trim();
          const tokenFromEnv = tokenEnvName ? process.env[tokenEnvName] : undefined;
          if (tokenEnvName && (!tokenFromEnv || tokenFromEnv.trim().length === 0)) {
            return {
              ok: false,
              message: `Environment variable "${tokenEnvName}" is unset or empty.`,
              exitCode: 2,
            };
          }
          const response = await daemonRequest<{
            readonly ok: true;
            readonly upstream: {
              readonly name: string;
              readonly proxyUrl: string;
              readonly authType: string;
            };
          }>("POST", "/api/mcp/upstreams", {
            baseUrl,
            body: {
              name,
              targetUrl,
              ...(flags.auth ? { authType: flags.auth } : {}),
              ...(tokenFromEnv !== undefined ? { token: tokenFromEnv } : {}),
              ...(flags["header-name"] ? { headerName: flags["header-name"] } : {}),
            },
          });
          return {
            ok: true,
            data: response,
            lines: [
              `Registered MCP auth proxy upstream ${response.upstream.name} (${response.upstream.authType}) -> ${response.upstream.proxyUrl}`,
            ],
          };
        }
        if (upAction === "rm") {
          const name = (positionals[2] ?? flags.name ?? "").trim();
          if (name.length === 0) {
            return { ok: false, message: "Usage: pnpm cli mcp up rm <name>", exitCode: 2 };
          }
          const response = await daemonRequest<{ readonly ok: true; readonly name: string; readonly deleted: boolean }>(
            "DELETE",
            `/api/mcp/upstreams/${encodeURIComponent(name)}`,
            { baseUrl },
          );
          return {
            ok: true,
            data: response,
            lines: [response.deleted ? `Removed MCP upstream ${name}.` : `MCP upstream ${name} was not registered.`],
          };
        }
        return {
          ok: false,
          message: `Unknown mcp up action "${upAction}". Expected ls, add, or rm.`,
          exitCode: 2,
        };
      }
      return {
        ok: false,
        message: `Unknown mcp subcommand "${subcommand}". Expected serve, attach, up, or ls.`,
        exitCode: 2,
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const skillCommand = defineCommand({
  name: "skill",
  summary: "Locate, print, or install the vibemux agent SKILL.md into Claude, Codex, and Agents directories",
  usage: "pnpm cli skill <path | print | setup|install [--dry-run] [--targets claude,codex,agents] [--home <dir>]> [--json]",
  flags: {
    "dry-run": { kind: "boolean", description: "Preview skill installation targets without writing files" },
    targets: { kind: "string", description: "Comma-separated install targets (claude,codex,agents)" },
    home: { kind: "string", description: "Base home directory for skill setup (defaults to user home directory)" },
  },
  run: ({ flags, positionals }, ctx) => {
    const subcommand = positionals[0] ?? "path";
    const skillPath = path.join(ctx.rootDir, "skills", "vibemux", "SKILL.md");
    if (!fs.existsSync(skillPath)) {
      return { ok: false, message: `Skill file not found at ${skillPath}.`, exitCode: 1 };
    }
    if (subcommand === "path") {
      return { ok: true, data: { path: skillPath }, lines: [skillPath] };
    }
    if (subcommand === "print") {
      const content = fs.readFileSync(skillPath, "utf8");
      const lines = content.replace(/\r?\n$/, "").split(/\r?\n/);
      return { ok: true, data: { path: skillPath, content }, lines };
    }
    if (subcommand === "setup" || subcommand === "install") {
      const parsedTargets = parseSkillTargets(flags.targets);
      if (!parsedTargets.ok) {
        return { ok: false, message: parsedTargets.message, exitCode: 2 };
      }
      const homeDir = flags.home ? path.resolve(ctx.cwd, flags.home) : os.homedir();
      const homeStat = lstatIfPresent(homeDir);
      if (homeStat?.isSymbolicLink()) {
        return { ok: false, message: `Refusing symlink home directory: ${homeDir}`, exitCode: 1 };
      }
      if (!homeStat) {
        if (!flags["dry-run"]) {
          fs.mkdirSync(homeDir, { recursive: true });
        } else {
          return { ok: false, message: `Home directory does not exist: ${homeDir}`, exitCode: 1 };
        }
      }
      const canonicalHome = fs.realpathSync(homeDir);
      const dryRun = flags["dry-run"];
      const destinations: { readonly target: SkillTargetName; readonly dest: string }[] = [];
      try {
        for (const target of parsedTargets.targets) {
          destinations.push({ target, dest: assertSafeSkillInstallTarget(canonicalHome, target) });
        }
      } catch (error: unknown) {
        return daemonErrorResult(error);
      }

      const installed = destinations.map(({ target, dest }) => {
        if (!dryRun) {
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          const destStat = lstatIfPresent(dest);
          if (destStat?.isSymbolicLink()) {
            throw new Error(`Refusing symlink skill destination: ${dest}`);
          }
          fs.copyFileSync(skillPath, dest);
        }
        return { target, path: dest, written: !dryRun };
      });
      const lines = installed.map(
        (entry) => `${entry.written ? "installed" : "dry-run"} [${entry.target}] ${entry.path}`,
      );
      return {
        ok: true,
        data: { source: skillPath, home: canonicalHome, dryRun, targets: installed },
        lines,
      };
    }
    return {
      ok: false,
      message: `Unknown skill subcommand "${subcommand}". Expected path, print, setup, or install.`,
      exitCode: 2,
    };
  },
});
