// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, Card, CardTitle, Checkbox, EmptyState, Input, Label, Textarea, cn } from "@repo/ui";
import { type FormEvent, useState } from "react";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  type AuditEntry,
  type BridgeTaskRecord,
  type McpAttachmentRecord,
  type MeshNodeRecord,
  formatShortTime,
  isTaskPendingApproval,
} from "../types.ts";
import { HarnessTag, OfflinePanelState, Select, StatusDot } from "./StatusPrimitives.tsx";

export interface PanelMeshProps {
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
}

interface RegisterNodeFormProps {
  readonly busy: boolean;
  readonly onSubmit: (payload: Record<string, unknown>) => Promise<boolean>;
  readonly onCancel: () => void;
}

function parseCapabilityCsv(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function RegisterNodeForm({ busy, onSubmit, onCancel }: RegisterNodeFormProps) {
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState("Mac");
  const [endpoint, setEndpoint] = useState("");
  const [allowedCapsInput, setAllowedCapsInput] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!id.trim() || !name.trim() || !endpoint.trim()) return;
    const allowedCapabilities = parseCapabilityCsv(allowedCapsInput);
    const ok = await onSubmit({
      id: id.trim(),
      name: name.trim(),
      kind,
      endpoint: endpoint.trim(),
      ...(allowedCapabilities.length > 0 ? { allowedCapabilities } : {}),
    });
    if (ok) {
      setId("");
      setName("");
      setEndpoint("");
      setAllowedCapsInput("");
    }
  }

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="grid gap-3 rounded-md bg-muted/40 p-3 sm:grid-cols-2 lg:grid-cols-5"
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="node-id">Node ID</Label>
        <Input
          id="node-id"
          value={id}
          onChange={(event) => setId(event.target.value)}
          placeholder="pi-home"
          required
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="node-name">Name</Label>
        <Input
          id="node-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Raspberry Pi Lab"
          required
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="node-kind">Kind</Label>
        <Select id="node-kind" value={kind} onChange={(event) => setKind(event.target.value)}>
          <option value="Mac">Mac</option>
          <option value="WindowsGpu">WindowsGpu</option>
          <option value="LinuxVps">LinuxVps</option>
          <option value="RaspberryPi">RaspberryPi</option>
          <option value="DockerSwarm">DockerSwarm</option>
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="node-endpoint">Endpoint</Label>
        <Input
          id="node-endpoint"
          value={endpoint}
          onChange={(event) => setEndpoint(event.target.value)}
          placeholder="http://100.64.0.12:4290"
          required
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="node-allowed-caps">Allowed capabilities</Label>
        <Input
          id="node-allowed-caps"
          value={allowedCapsInput}
          onChange={(event) => setAllowedCapsInput(event.target.value)}
          placeholder="claude, codex, shell"
        />
      </div>
      <div className="flex items-center justify-end gap-2 sm:col-span-2 lg:col-span-5">
        <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" className="min-h-11 sm:min-h-8" loading={busy}>
          Save Node
        </Button>
      </div>
    </form>
  );
}

interface DispatchFormProps {
  readonly nodes: readonly MeshNodeRecord[];
  readonly busy: boolean;
  readonly onDispatch: (payload: Record<string, unknown>) => Promise<boolean>;
}

function DispatchForm({ nodes, busy, onDispatch }: DispatchFormProps) {
  const [sourceHarness, setSourceHarness] = useState("claude");
  const [targetNodeId, setTargetNodeId] = useState(nodes[0]?.id ?? "");
  const [targetHarness, setTargetHarness] = useState("codex");
  const [prompt, setPrompt] = useState("");
  const [requiresApproval, setRequiresApproval] = useState(true);

  const resolvedNodeId = nodes.some((n) => n.id === targetNodeId) ? targetNodeId : (nodes[0]?.id ?? "");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resolvedNodeId || !prompt.trim()) return;
    const ok = await onDispatch({
      sourceHarness,
      targetNodeId: resolvedNodeId,
      targetHarness,
      prompt: prompt.trim(),
      requiresApproval,
    });
    if (ok) setPrompt("");
  }

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="flex flex-col gap-3"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="bridge-source">Source Agent</Label>
          <Select
            id="bridge-source"
            value={sourceHarness}
            onChange={(event) => setSourceHarness(event.target.value)}
          >
            <option value="claude">claude</option>
            <option value="codex">codex</option>
            <option value="agy">agy</option>
            <option value="chatgpt-mobile">chatgpt-mobile</option>
            <option value="alphaphone">alphaphone</option>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="bridge-node">Target Node</Label>
          <Select
            id="bridge-node"
            value={resolvedNodeId}
            onChange={(event) => setTargetNodeId(event.target.value)}
            disabled={nodes.length === 0}
          >
            {nodes.length === 0 ? <option value="">No nodes online</option> : null}
            {nodes.map((node) => (
              <option key={node.id} value={node.id}>
                {node.name} ({node.kind}){node.online ? "" : " [offline]"}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="bridge-target">Target Agent</Label>
          <Select
            id="bridge-target"
            value={targetHarness}
            onChange={(event) => setTargetHarness(event.target.value)}
          >
            <option value="codex">codex</option>
            <option value="claude">claude</option>
            <option value="agy">agy</option>
            <option value="shell">shell</option>
          </Select>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="bridge-prompt">Cross-Agent Prompt</Label>
        <Textarea
          id="bridge-prompt"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="Run pnpm check on the GPU workstation and report failures..."
          rows={2}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Checkbox
            id="bridge-approval"
            checked={requiresApproval}
            onCheckedChange={(checked) => setRequiresApproval(checked === true)}
          />
          <Label htmlFor="bridge-approval">Require human approval before execution</Label>
        </div>
        <Button
          type="submit"
          variant="primary"
          className="min-h-11 sm:min-h-9"
          disabled={!resolvedNodeId || !prompt.trim()}
          loading={busy}
        >
          Dispatch Task
        </Button>
      </div>
    </form>
  );
}

interface TaskRowProps {
  readonly task: BridgeTaskRecord;
  readonly busyAction: string | null;
  readonly onApprove: () => void;
  readonly onReject: () => void;
}

function TaskRow({ task, busyAction, onApprove, onReject }: TaskRowProps) {
  const pending = isTaskPendingApproval(task);
  const statusLower = task.status.toLowerCase();
  const tone = pending
    ? "warn"
    : statusLower.includes("complete")
      ? "ok"
      : statusLower.includes("fail") || statusLower.includes("reject")
        ? "destructive"
        : "info";

  return (
    <li className={cn("flex flex-col gap-2 py-3 first:pt-0 last:pb-0", pending && "rounded-md bg-warn/5 px-2.5 py-3")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <HarnessTag harness={task.sourceHarness} />
          <span className="text-muted-foreground">→</span>
          <HarnessTag harness={task.targetHarness} />
          <span className="font-mono text-muted-foreground">@{task.targetNodeId}</span>
        </div>
        <span className="inline-flex items-center gap-1.5 font-mono text-xs font-medium">
          <StatusDot tone={tone} label={`Task ${task.id} ${task.status}`} />
          <span>{task.status}</span>
        </span>
      </div>

      <p className="text-sm text-foreground">{task.prompt}</p>

      {task.response ? (
        <p className="rounded-sm bg-muted px-2.5 py-1.5 font-mono text-xs text-muted-foreground">
          {task.response}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="font-mono">
          {task.id} · {formatShortTime(task.updatedAt)}
        </span>
        {pending ? (
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <Button
              type="button"
              variant="primary"
              size="md"
              className="min-h-11 flex-1 sm:min-h-9 sm:flex-initial"
              loading={busyAction === `approve:${task.id}`}
              onClick={onApprove}
            >
              Approve
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="md"
              className="min-h-11 flex-1 sm:min-h-9 sm:flex-initial"
              loading={busyAction === `reject:${task.id}`}
              onClick={onReject}
            >
              Reject
            </Button>
          </div>
        ) : null}
      </div>
    </li>
  );
}

interface McpEcosystemCardProps {
  readonly attachments: readonly McpAttachmentRecord[];
  readonly busy: boolean;
  readonly onAttach: (payload: Record<string, unknown>) => Promise<boolean>;
}

function McpEcosystemCard({ attachments, busy, onAttach }: McpEcosystemCardProps) {
  const [showForm, setShowForm] = useState(false);
  const [kind, setKind] = useState("nubstack");
  const [name, setName] = useState("");
  const [transport, setTransport] = useState("stdio");
  const [commandOrUrl, setCommandOrUrl] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || !commandOrUrl.trim()) return;
    const ok = await onAttach({
      kind,
      name: name.trim(),
      transport,
      commandOrUrl: commandOrUrl.trim(),
    });
    if (ok) {
      setName("");
      setCommandOrUrl("");
      setShowForm(false);
    }
  }

  return (
    <Card className="gap-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>MCP Ecosystem</CardTitle>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 sm:min-h-8"
          onClick={() => setShowForm((prev) => !prev)}
        >
          {showForm ? "Close" : "Attach MCP"}
        </Button>
      </div>

      {showForm ? (
        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="grid gap-2.5 rounded-md bg-muted/40 p-3 sm:grid-cols-2"
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor="mcp-kind">Preset</Label>
            <Select id="mcp-kind" value={kind} onChange={(event) => setKind(event.target.value)}>
              <option value="nubstack">nubstack</option>
              <option value="smthrs">smthrs</option>
              <option value="custom">custom</option>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="mcp-transport">Transport</Label>
            <Select
              id="mcp-transport"
              value={transport}
              onChange={(event) => setTransport(event.target.value)}
            >
              <option value="stdio">stdio</option>
              <option value="http">http</option>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="mcp-name">Server Name</Label>
            <Input
              id="mcp-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="nubstack-knowledge"
              required
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="mcp-cmd">Command or URL</Label>
            <Input
              id="mcp-cmd"
              value={commandOrUrl}
              onChange={(event) => setCommandOrUrl(event.target.value)}
              placeholder="nubstack mcp --data-dir ~/.nubstack"
              required
            />
          </div>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="submit" variant="primary" size="sm" className="min-h-11 sm:min-h-8" loading={busy}>
              Attach
            </Button>
          </div>
        </form>
      ) : null}

      {attachments.length === 0 ? (
        <EmptyState title="No external MCP servers attached" className="p-4" />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {attachments.map((mcp) => (
            <li key={mcp.id} className="flex items-start justify-between gap-2 py-2.5 text-xs first:pt-0 last:pb-0">
              <div className="flex min-w-0 flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-foreground">{mcp.name}</span>
                  <HarnessTag harness={mcp.kind} />
                  <span className="font-mono text-muted-foreground">{mcp.transport}</span>
                </div>
                <span className="truncate font-mono text-muted-foreground">{mcp.commandOrUrl}</span>
              </div>
              <span className="shrink-0 font-mono text-muted-foreground">
                {mcp.toolsCount} tools · {mcp.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

interface AuditCardProps {
  readonly audit: readonly AuditEntry[];
}

function AuditCard({ audit }: AuditCardProps) {
  return (
    <Card className="gap-3 p-4">
      <CardTitle>Append-Only Audit Log</CardTitle>
      {audit.length === 0 ? (
        <EmptyState title="No audit events recorded yet" className="p-4" />
      ) : (
        <ul className="flex max-h-80 flex-col divide-y divide-border overflow-auto">
          {audit.map((entry) => (
            <li key={entry.id} className="flex items-start justify-between gap-3 py-2 text-xs first:pt-0 last:pb-0">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="font-mono font-medium text-primary">{entry.kind}</span>
                <span className="text-foreground">{entry.summary}</span>
              </div>
              <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                {formatShortTime(entry.ts)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function PanelMesh({ state, store }: PanelMeshProps) {
  const [showAddNode, setShowAddNode] = useState(false);

  if (!state.snapshot.connected) {
    return (
      <OfflinePanelState
        reason={state.snapshot.reason}
        authRequired={state.snapshot.authRequired}
        refreshing={state.refreshing}
        onRetry={() => {
          void store.refresh();
        }}
      />
    );
  }

  const { nodes, tasks, mcpAttachments, audit } = state.snapshot;
  const sortedTasks = [...tasks].sort((a, b) => {
    const aPending = isTaskPendingApproval(a) ? 0 : 1;
    const bPending = isTaskPendingApproval(b) ? 0 : 1;
    if (aPending !== bPending) return aPending - bPending;
    return b.updatedAt - a.updatedAt;
  });

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <Card className="gap-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Mesh Nodes</CardTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 sm:min-h-8"
            onClick={() => setShowAddNode((prev) => !prev)}
          >
            {showAddNode ? "Close" : "Register Node"}
          </Button>
        </div>

        {showAddNode ? (
          <RegisterNodeForm
            busy={state.busyAction === "add-node"}
            onCancel={() => setShowAddNode(false)}
            onSubmit={async (payload) => {
              const res = await store.runAction(
                "add-node",
                "/api/nodes",
                payload,
                `Registered node ${String(payload.name)}`,
              );
              if (res.ok) setShowAddNode(false);
              return res.ok;
            }}
          />
        ) : null}

        {nodes.length === 0 ? (
          <EmptyState title="No mesh nodes registered yet" className="p-4" />
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {nodes.map((node) => (
              <li key={node.id} className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-semibold text-foreground">{node.name}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {node.kind} · {node.id}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium">
                      <StatusDot
                        tone={node.online ? "ok" : "muted"}
                        label={`Node ${node.name} ${node.online ? "Online" : "Offline"}`}
                      />
                      <span>{node.online ? "Online" : "Offline"}</span>
                    </span>
                    {node.allowedCapabilities !== undefined ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="min-h-11 px-2 text-xs sm:h-7 sm:min-h-0"
                        loading={state.busyAction === `node-unrestrict:${node.id}`}
                        onClick={() => {
                          void store.runAction(
                            `node-unrestrict:${node.id}`,
                            `/api/nodes/${encodeURIComponent(node.id)}/policy`,
                            { allowedCapabilities: null },
                            `Reset ${node.name} to unrestricted capabilities`,
                          );
                        }}
                      >
                        Reset Unrestricted
                      </Button>
                    ) : null}
                  </div>
                </div>
                <span className="truncate font-mono text-xs text-muted-foreground">{node.endpoint}</span>
                <div className="flex flex-wrap items-center gap-3 pt-0.5">
                  {node.allowedCapabilities === undefined ? (
                    <span className="font-mono text-xs text-info">allow: * (unrestricted)</span>
                  ) : node.allowedCapabilities.length === 0 ? (
                    <span className="font-mono text-xs text-warn">allow: none (deny-by-default)</span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="font-mono text-xs text-muted-foreground">allow:</span>
                      {node.allowedCapabilities.map((cap) => (
                        <span
                          key={`allow:${cap}`}
                          className="inline-flex items-center rounded-sm bg-ok/15 px-1.5 py-0.5 font-mono text-xs text-ok"
                        >
                          {cap}
                        </span>
                      ))}
                    </div>
                  )}
                  {node.capabilities.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="font-mono text-xs text-muted-foreground">caps:</span>
                      {node.capabilities.map((cap) => (
                        <HarnessTag key={`cap:${cap}`} harness={cap} />
                      ))}
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <Card className="gap-4 p-4">
          <CardTitle>Any-Agent Dispatch</CardTitle>
          <DispatchForm
            nodes={nodes}
            busy={state.busyAction === "bridge-dispatch"}
            onDispatch={async (payload) => {
              const res = await store.runAction(
                "bridge-dispatch",
                "/api/bridge/dispatch",
                payload,
                `Dispatched task to ${String(payload.targetHarness)}@${String(payload.targetNodeId)}`,
              );
              return res.ok;
            }}
          />
        </Card>

        <Card className="gap-3 p-4">
          <CardTitle>Task &amp; Approval Queue</CardTitle>
          {sortedTasks.length === 0 ? (
            <EmptyState title="No cross-agent bridge tasks yet" className="p-4" />
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {sortedTasks.map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  busyAction={state.busyAction}
                  onApprove={() => {
                    void store.runAction(
                      `approve:${task.id}`,
                      `/api/bridge/tasks/${encodeURIComponent(task.id)}/approve`,
                      {},
                      `Approved task ${task.id}`,
                    );
                  }}
                  onReject={() => {
                    void store.runAction(
                      `reject:${task.id}`,
                      `/api/bridge/tasks/${encodeURIComponent(task.id)}/reject`,
                      {},
                      `Rejected task ${task.id}`,
                    );
                  }}
                />
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <McpEcosystemCard
          attachments={mcpAttachments}
          busy={state.busyAction === "add-mcp"}
          onAttach={async (payload) => {
            const res = await store.runAction(
              "add-mcp",
              "/api/mcp/attachments",
              payload,
              `Attached MCP server ${String(payload.name)}`,
            );
            return res.ok;
          }}
        />
        <AuditCard audit={audit} />
      </div>
    </div>
  );
}
