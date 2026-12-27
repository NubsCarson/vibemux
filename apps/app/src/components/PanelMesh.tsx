// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  EmptyState,
  Input,
  Label,
  Spinner,
  Textarea,
  cn,
  focusRing,
} from "@repo/ui";
import { type FormEvent, useState } from "react";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  type AuditEntry,
  type BridgeTaskRecord,
  type ConfigResponse,
  type ConfigUpdateRequest,
  type McpAttachmentKind,
  type McpAttachmentRecord,
  type MeshNodeKind,
  type MeshNodeRecord,
  type NodeBootstrapKind,
  type NodeBootstrapScript,
  type NodePingResult,
  type PairPeerRequest,
  type PreviewUrlEntry,
  type SafetyPosture,
  type SshHostRecord,
  type TerminalViewMode,
  extractBootstrapHostAlias,
  formatShortTime,
  inferBootstrapKindFromNodeKind,
  isHttpPreviewUrl,
  isTaskPendingApproval,
  isVncSchemeUrl,
  normalizeMcpAttachmentKind,
  parseMeshNodeKind,
  parseTerminalViewMode,
  validateNodeScreenUrl,
} from "../types.ts";
import { McpUpstreamsSection } from "./McpUpstreamsSection.tsx";
import { RemoteScreenControlSection } from "./RemoteScreenControlSection.tsx";
import { RexSessionsSection } from "./RexSessionsSection.tsx";
import { HarnessTag, McpKindBadge, OfflinePanelState, Select, StatusDot } from "./StatusPrimitives.tsx";
import { WebPreviewPane } from "./WebPreviewPane.tsx";

export interface PanelMeshProps {
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly onOpenSession?: (projectId: string, sessionId: string) => void;
}

const EMPTY_PREVIEW_URLS: readonly PreviewUrlEntry[] = [];

function parseCapabilityCsv(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return Promise.resolve();
  }
  return navigator.clipboard.writeText(text).catch(() => undefined);
}

function supportsBootstrapScript(node: MeshNodeRecord): boolean {
  return (
    node.endpoint.startsWith("ssh://") ||
    node.kind === "LinuxVps" ||
    node.kind === "RaspberryPi"
  );
}

interface PairPeerCollapsibleFormProps {
  readonly busy: boolean;
  readonly error: string | null;
  readonly onSubmit: (request: PairPeerRequest) => Promise<boolean>;
  readonly onClose: () => void;
}

function PairPeerCollapsibleForm({
  busy,
  error,
  onSubmit,
  onClose,
}: PairPeerCollapsibleFormProps) {
  const [pairingUrl, setPairingUrl] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<MeshNodeKind>("Mac");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedUrl = pairingUrl.trim();
    if (!trimmedUrl) return;
    const trimmedName = name.trim();
    const ok = await onSubmit({
      pairingUrl: trimmedUrl,
      ...(trimmedName ? { name: trimmedName } : {}),
      kind,
    });
    if (ok) {
      setPairingUrl("");
      setName("");
      onClose();
    }
  }

  return (
    <form
      aria-label="Pair Peer Mac form"
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="flex flex-col gap-3 rounded-xl border border-foreground/12 bg-card/70 p-4 shadow-sm backdrop-blur-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-xs font-semibold text-foreground">Pair Peer Mac or Remote Daemon</h3>
          <p className="text-xs text-muted-foreground">
            Paste a peer daemon #pair= or vibemux://pair link to exchange and store its Bearer token locally.
          </p>
        </div>
      </div>

      {error ? (
        <Alert variant="destructive" className="py-2 text-xs">
          {error}
        </Alert>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="peer-pairing-url">Peer Pairing Link</Label>
        <Input
          id="peer-pairing-url"
          value={pairingUrl}
          onChange={(event) => setPairingUrl(event.target.value)}
          placeholder="http://100.64.0.10:4390/#pair=... or vibemux://pair#pair=..."
          className="font-mono text-xs"
          required
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="peer-node-name">Name (optional)</Label>
          <Input
            id="peer-node-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Mac Studio"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="peer-node-kind">Device Kind</Label>
          <Select
            id="peer-node-kind"
            value={kind}
            onChange={(event) => setKind(parseMeshNodeKind(event.target.value))}
          >
            <option value="Mac">Mac</option>
            <option value="LinuxVps">LinuxVps</option>
            <option value="RaspberryPi">RaspberryPi</option>
            <option value="WindowsGpu">WindowsGpu</option>
            <option value="DockerSwarm">DockerSwarm</option>
          </Select>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11 rounded-full px-3 text-xs sm:h-8 sm:min-h-0"
          onClick={onClose}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={pairingUrl.trim().length === 0}
          loading={busy}
          className="min-h-11 rounded-full px-4 text-xs sm:h-8 sm:min-h-0"
        >
          Pair Peer
        </Button>
      </div>
    </form>
  );
}

interface BootstrapScriptDialogProps {
  readonly open: boolean;
  readonly host: string;
  readonly kind: NodeBootstrapKind;
  readonly script: NodeBootstrapScript | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onChangeKind: (kind: NodeBootstrapKind) => void;
  readonly onOpenChange: (open: boolean) => void;
}

const BOOTSTRAP_KIND_OPTIONS: readonly { readonly id: NodeBootstrapKind; readonly label: string }[] = [
  { id: "LinuxVps", label: "Linux VPS" },
  { id: "RaspberryPi", label: "Raspberry Pi" },
  { id: "Mac", label: "macOS" },
];

function BootstrapScriptDialog({
  open,
  host,
  kind,
  script,
  loading,
  error,
  onChangeKind,
  onOpenChange,
}: BootstrapScriptDialogProps) {
  const [copiedTarget, setCopiedTarget] = useState<"command" | "unit" | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl rounded-xl border-foreground/10 bg-popover/90 shadow-lg backdrop-blur-xl">
        <div className="flex flex-col gap-1 pr-6">
          <DialogTitle>Setup Script · {host || "Remote Host"}</DialogTitle>
          <p className="text-xs text-muted-foreground">
            Read-only bootstrap command and background service definition for running Vibemux on this node.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Bootstrap target platform"
            className="inline-flex items-center rounded-lg border border-foreground/10 bg-foreground/5 p-0.5"
          >
            {BOOTSTRAP_KIND_OPTIONS.map((option) => {
              const active = kind === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setCopiedTarget(null);
                    onChangeKind(option.id);
                  }}
                  className={cn(
                    focusRing,
                    "min-h-9 rounded-md px-2.5 text-xs font-medium transition-colors sm:h-7 sm:min-h-0",
                    active
                      ? "bg-card/95 text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          {script ? (
            <span className="font-mono text-xs text-muted-foreground">{script.serviceFileName}</span>
          ) : null}
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-8">
            <Spinner label="Loading bootstrap script" />
          </div>
        ) : error ? (
          <Alert variant="destructive" className="text-xs">
            {error}
          </Alert>
        ) : script ? (
          <div className="flex min-w-0 flex-col gap-3.5">
            <div className="flex min-w-0 flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground">1-Line Install Command</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={copiedTarget === "command" ? "Copied install command" : "Copy install command"}
                  className={cn(
                    "min-h-9 rounded-full border-foreground/15 px-3 font-mono text-xs sm:h-7 sm:min-h-0",
                    copiedTarget === "command" ? "text-foreground" : "text-muted-foreground",
                  )}
                  onClick={() => {
                    void copyTextToClipboard(script.installCommand).then(() => {
                      setCopiedTarget("command");
                    });
                  }}
                >
                  {copiedTarget === "command" ? "Copied" : "Copy Command"}
                </Button>
              </div>
              <pre className="m-0 overflow-x-auto rounded-lg border border-foreground/10 bg-background/80 p-3 font-mono text-xs leading-relaxed text-foreground">
                <code>{script.installCommand}</code>
              </pre>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground">
                  Service Unit ({script.serviceFileName})
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={copiedTarget === "unit" ? "Copied service unit" : "Copy service unit"}
                  className={cn(
                    "min-h-9 rounded-full border-foreground/15 px-3 font-mono text-xs sm:h-7 sm:min-h-0",
                    copiedTarget === "unit" ? "text-foreground" : "text-muted-foreground",
                  )}
                  onClick={() => {
                    void copyTextToClipboard(script.serviceContent).then(() => {
                      setCopiedTarget("unit");
                    });
                  }}
                >
                  {copiedTarget === "unit" ? "Copied" : "Copy Unit"}
                </Button>
              </div>
              <pre className="m-0 max-h-56 overflow-auto rounded-lg border border-foreground/10 bg-background/80 p-3 font-mono text-xs leading-relaxed text-foreground">
                <code>{script.serviceContent}</code>
              </pre>
            </div>

            {script.notes.length > 0 ? (
              <ul className="flex list-disc flex-col gap-1 pl-5 text-xs text-muted-foreground">
                {script.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        <div className="flex items-center justify-end pt-1">
          <DialogClose asChild>
            <Button type="button" variant="secondary" size="sm" className="min-h-11 rounded-full px-4 sm:min-h-8">
              Done
            </Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface RegisterNodeDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly busy: boolean;
  readonly onSubmit: (payload: Record<string, unknown>) => Promise<boolean>;
}

function RegisterNodeDialog({ open, onOpenChange, busy, onSubmit }: RegisterNodeDialogProps) {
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
      onOpenChange(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md rounded-xl border-foreground/10 bg-popover/85 shadow-lg backdrop-blur-xl">
        <DialogTitle>Register Mesh Node</DialogTitle>
        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="flex flex-col gap-3.5"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="node-id">Node ID</Label>
              <Input
                id="node-id"
                value={id}
                onChange={(event) => setId(event.target.value)}
                placeholder="pi-home"
                required
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="node-kind">Kind</Label>
              <Select id="node-kind" value={kind} onChange={(event) => setKind(event.target.value)}>
                <option value="Mac">Mac</option>
                <option value="WindowsGpu">WindowsGpu</option>
                <option value="LinuxVps">LinuxVps</option>
                <option value="RaspberryPi">RaspberryPi</option>
                <option value="DockerSwarm">DockerSwarm</option>
              </Select>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="node-name">Name</Label>
            <Input
              id="node-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Raspberry Pi Lab"
              required
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="node-endpoint">Endpoint</Label>
            <Input
              id="node-endpoint"
              value={endpoint}
              onChange={(event) => setEndpoint(event.target.value)}
              placeholder="http://100.64.0.12:4390"
              required
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="node-allowed-caps">Allowed capabilities</Label>
            <Input
              id="node-allowed-caps"
              value={allowedCapsInput}
              onChange={(event) => setAllowedCapsInput(event.target.value)}
              placeholder="claude, codex, shell"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <DialogClose asChild>
              <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="primary" size="sm" className="min-h-11 sm:min-h-8" loading={busy}>
              Save Node
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface DispatchTaskDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly nodes: readonly MeshNodeRecord[];
  readonly busy: boolean;
  readonly onDispatch: (payload: Record<string, unknown>) => Promise<boolean>;
}

function DispatchTaskDialog({
  open,
  onOpenChange,
  nodes,
  busy,
  onDispatch,
}: DispatchTaskDialogProps) {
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
    if (ok) {
      setPrompt("");
      onOpenChange(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg rounded-xl border-foreground/10 bg-popover/85 shadow-lg backdrop-blur-xl">
        <DialogTitle>Dispatch Cross-Agent Task</DialogTitle>
        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="flex flex-col gap-3.5"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="bridge-source">Source Agent</Label>
              <Select
                id="bridge-source"
                value={sourceHarness}
                onChange={(event) => setSourceHarness(event.target.value)}
              >
                <option value="claude">claude</option>
                <option value="codex">codex</option>
                <option value="agy">agy</option>
                <option value="opencode">OpenCode</option>
                <option value="chatgpt-mobile">chatgpt-mobile</option>
                <option value="alphaphone">alphaphone</option>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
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
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="bridge-target">Target Agent</Label>
              <Select
                id="bridge-target"
                value={targetHarness}
                onChange={(event) => setTargetHarness(event.target.value)}
              >
                <option value="codex">codex</option>
                <option value="claude">claude</option>
                <option value="agy">agy</option>
                <option value="opencode">OpenCode</option>
                <option value="shell">shell</option>
              </Select>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bridge-prompt">Cross-Agent Prompt</Label>
            <Textarea
              id="bridge-prompt"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="Run pnpm check on the GPU workstation and report failures..."
              rows={3}
            />
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="bridge-approval"
              checked={requiresApproval}
              onCheckedChange={(checked) => setRequiresApproval(checked === true)}
            />
            <Label htmlFor="bridge-approval" className="font-normal">
              Require human approval before execution
            </Label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <DialogClose asChild>
              <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8">
                Cancel
              </Button>
            </DialogClose>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              className="min-h-11 sm:min-h-8"
              disabled={!resolvedNodeId || !prompt.trim()}
              loading={busy}
            >
              Send Dispatch
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface AttachMcpDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly busy: boolean;
  readonly onAttach: (payload: Record<string, unknown>) => Promise<boolean>;
}

const MCP_PLACEHOLDERS: Readonly<
  Record<McpAttachmentKind, { readonly name: string; readonly cmd: string }>
> = {
  nubstack: { name: "nubstack-knowledge", cmd: "nubstack mcp --data-dir ~/.nubstack" },
  smthrs: { name: "smthrs-mesh", cmd: "http://127.0.0.1:4310/mcp" },
  bluebox: { name: "bluebox-voice", cmd: "http://127.0.0.1:4290/mcp" },
  custom: { name: "custom-mcp", cmd: "npx @org/mcp-server" },
};

function AttachMcpDialog({ open, onOpenChange, busy, onAttach }: AttachMcpDialogProps) {
  const [kind, setKind] = useState<McpAttachmentKind>("nubstack");
  const [name, setName] = useState("");
  const [transport, setTransport] = useState("stdio");
  const [commandOrUrl, setCommandOrUrl] = useState("");

  const hint = MCP_PLACEHOLDERS[kind];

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
      onOpenChange(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md rounded-xl border-foreground/10 bg-popover/85 shadow-lg backdrop-blur-xl">
        <DialogTitle>Attach MCP Server</DialogTitle>
        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="flex flex-col gap-3.5"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mcp-kind">Preset</Label>
              <Select
                id="mcp-kind"
                value={kind}
                onChange={(event) => setKind(normalizeMcpAttachmentKind(event.target.value))}
              >
                <option value="nubstack">nubstack</option>
                <option value="smthrs">smthrs</option>
                <option value="bluebox">bluebox</option>
                <option value="custom">custom</option>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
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
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-name">Server Name</Label>
            <Input
              id="mcp-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={hint.name}
              required
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-cmd">Command or URL</Label>
            <Input
              id="mcp-cmd"
              value={commandOrUrl}
              onChange={(event) => setCommandOrUrl(event.target.value)}
              placeholder={hint.cmd}
              required
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <DialogClose asChild>
              <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="primary" size="sm" className="min-h-11 sm:min-h-8" loading={busy}>
              Attach
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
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
        : "muted";

  return (
    <li className="flex flex-col gap-2 px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <HarnessTag harness={task.sourceHarness} />
          <span className="text-muted-foreground">→</span>
          <HarnessTag harness={task.targetHarness} />
          <span className="font-mono text-muted-foreground">@{task.targetNodeId}</span>
        </div>
        <span className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
          <StatusDot tone={tone} label={`Task ${task.id} ${task.status}`} />
          <span>{task.status}</span>
        </span>
      </div>

      <p className="text-sm text-foreground">{task.prompt}</p>

      {task.response ? (
        <p className="rounded-lg border border-foreground/8 bg-foreground/5 px-2.5 py-1.5 font-mono text-xs text-muted-foreground">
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
              size="sm"
              className="min-h-11 flex-1 sm:h-8 sm:min-h-0 sm:flex-initial"
              loading={busyAction === `approve:${task.id}`}
              onClick={onApprove}
            >
              Approve
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="min-h-11 flex-1 sm:h-8 sm:min-h-0 sm:flex-initial"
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

interface NodeScreenInlineEditorProps {
  readonly node: MeshNodeRecord;
  readonly saving: boolean;
  readonly serverError: string | null;
  readonly onSave: (vncUrl: string | null) => Promise<boolean>;
  readonly onClearError: () => void;
  readonly onClose: () => void;
}

function NodeScreenInlineEditor({
  node,
  saving,
  serverError,
  onSave,
  onClearError,
  onClose,
}: NodeScreenInlineEditorProps) {
  const [draft, setDraft] = useState(node.vncUrl ?? "");
  const [localError, setLocalError] = useState<string | null>(null);
  const error = localError ?? serverError;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const check = validateNodeScreenUrl(draft);
    if (!check.ok) {
      setLocalError(check.error);
      return;
    }
    setLocalError(null);
    const ok = await onSave(check.url);
    if (ok) onClose();
  }

  return (
    <form
      aria-label={`Screen URL editor for ${node.name}`}
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="mt-1 flex flex-col gap-2 rounded-lg border border-foreground/10 bg-background/70 p-2.5"
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`node-screen-${node.id}`} className="text-xs text-muted-foreground">
          Remote Screen / VNC or noVNC URL
        </Label>
        <Input
          id={`node-screen-${node.id}`}
          aria-label={`Screen URL for ${node.name}`}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            if (localError) setLocalError(null);
            if (serverError) onClearError();
          }}
          placeholder="https://novnc.local:6080/vnc.html or vnc://mac-studio.local:5900"
          className="h-8 font-mono text-xs"
        />
      </div>

      {error ? (
        <Alert variant="destructive" className="py-1.5 text-xs">
          {error}
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {node.vncUrl ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-9 rounded-full px-2.5 text-xs text-muted-foreground hover:text-destructive sm:h-7 sm:min-h-0"
            disabled={saving}
            onClick={() => {
              void onSave(null).then((ok) => {
                if (ok) {
                  setDraft("");
                  onClose();
                }
              });
            }}
          >
            Clear
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-9 rounded-full px-2.5 text-xs sm:h-7 sm:min-h-0"
          onClick={onClose}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          loading={saving}
          className="min-h-9 rounded-full px-3 text-xs sm:h-7 sm:min-h-0"
        >
          Save Screen
        </Button>
      </div>
    </form>
  );
}

interface NodeRowProps {
  readonly node: MeshNodeRecord;
  readonly pingResult?: NodePingResult;
  readonly busy: boolean;
  readonly screenSaving: boolean;
  readonly screenError: string | null;
  readonly onResetUnrestricted: () => void;
  readonly onOpenBootstrap?: () => void;
  readonly onOpenScreenPreview: (url: string, label: string) => void;
  readonly onSaveScreenUrl: (vncUrl: string | null) => Promise<boolean>;
  readonly onClearScreenError: () => void;
}

function NodeRow({
  node,
  pingResult,
  busy,
  screenSaving,
  screenError,
  onResetUnrestricted,
  onOpenBootstrap,
  onOpenScreenPreview,
  onSaveScreenUrl,
  onClearScreenError,
}: NodeRowProps) {
  const [screenEditorOpen, setScreenEditorOpen] = useState(false);
  const showBootstrap = supportsBootstrapScript(node) && onOpenBootstrap !== undefined;
  const vncUrl = node.vncUrl?.trim() ?? "";
  const hasHttpScreen = vncUrl.length > 0 && isHttpPreviewUrl(vncUrl);
  const hasVncScheme = vncUrl.length > 0 && isVncSchemeUrl(vncUrl);

  return (
    <li className="flex flex-col gap-1.5 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <StatusDot
            tone={node.online ? "ok" : "muted"}
            label={`Node ${node.name} ${node.online ? "Online" : "Offline"}`}
          />
          <span className="truncate text-sm font-medium text-foreground">{node.name}</span>
          <span className="font-mono text-xs text-muted-foreground">
            {node.kind} · {node.id}
          </span>
          {node.hasToken ? (
            <span className="inline-flex items-center rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs text-muted-foreground">
              Paired token
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {pingResult ? (
            <>
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-xs font-medium",
                  pingResult.reachable
                    ? "border-foreground/10 bg-foreground/5 text-foreground"
                    : "border-destructive/25 bg-destructive/10 text-destructive",
                )}
              >
                {pingResult.reachable ? (
                  <StatusDot tone="ok" label={`Node ${node.name} reachable`} />
                ) : null}
                <span>{pingResult.reachable ? "Reachable" : "Unreachable"}</span>
              </span>
              {pingResult.reachable ? (
                <span className="inline-flex items-center rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                  {pingResult.latencyMs} ms
                </span>
              ) : null}
            </>
          ) : (
            <span className="font-mono text-xs text-muted-foreground">
              {node.online ? "Online" : "Offline"}
            </span>
          )}
          {hasHttpScreen ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={`Open screen for ${node.name}`}
              className="min-h-11 rounded-full border-foreground/15 bg-foreground/5 px-2.5 text-xs text-foreground hover:bg-foreground/10 sm:h-7 sm:min-h-0"
              onClick={() => onOpenScreenPreview(vncUrl, `${node.name} Screen`)}
            >
              Screen
            </Button>
          ) : hasVncScheme ? (
            <a
              href={vncUrl}
              aria-label={`Open screen for ${node.name}`}
              className={cn(
                focusRing,
                "inline-flex min-h-11 items-center rounded-full border border-foreground/15 bg-foreground/5 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-foreground/10 sm:h-7 sm:min-h-0",
              )}
            >
              Screen ↗
            </a>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={`Screen for ${node.name}`}
              aria-expanded={screenEditorOpen}
              className="min-h-11 rounded-full border-foreground/15 bg-card/50 px-2.5 text-xs hover:bg-foreground/8 sm:h-7 sm:min-h-0"
              onClick={() => setScreenEditorOpen((prev) => !prev)}
            >
              Screen
            </Button>
          )}
          {vncUrl ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Edit screen URL for ${node.name}`}
              aria-expanded={screenEditorOpen}
              className="min-h-11 rounded-full px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
              onClick={() => setScreenEditorOpen((prev) => !prev)}
            >
              Edit Screen
            </Button>
          ) : null}
          {showBootstrap ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={`Setup Script for ${node.name}`}
              className="min-h-11 rounded-full border-foreground/15 bg-card/50 px-2.5 text-xs hover:bg-foreground/8 sm:h-7 sm:min-h-0"
              onClick={onOpenBootstrap}
            >
              Setup Script
            </Button>
          ) : null}
          {node.allowedCapabilities !== undefined ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
              loading={busy}
              onClick={onResetUnrestricted}
            >
              Reset Unrestricted
            </Button>
          ) : null}
        </div>
      </div>

      <span title={node.endpoint} className="truncate font-mono text-xs text-muted-foreground">
        {node.endpoint}
      </span>

      {vncUrl ? (
        <span title={vncUrl} className="truncate font-mono text-xs text-muted-foreground">
          screen: {vncUrl}
        </span>
      ) : null}

      {pingResult && !pingResult.reachable && pingResult.error ? (
        <span className="font-mono text-xs text-destructive">{pingResult.error}</span>
      ) : null}

      {screenEditorOpen ? (
        <NodeScreenInlineEditor
          key={`${node.id}:${vncUrl}`}
          node={node}
          saving={screenSaving}
          serverError={screenError}
          onSave={onSaveScreenUrl}
          onClearError={onClearScreenError}
          onClose={() => setScreenEditorOpen(false)}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-3 pt-0.5">
        {node.allowedCapabilities === undefined ? (
          <span className="font-mono text-xs text-muted-foreground">allow: * (unrestricted)</span>
        ) : node.allowedCapabilities.length === 0 ? (
          <span className="font-mono text-xs text-warn">allow: none (deny-by-default)</span>
        ) : (
          <div className="flex flex-wrap items-center gap-1">
            <span className="font-mono text-xs text-muted-foreground">allow:</span>
            {node.allowedCapabilities.map((cap) => (
              <span
                key={`allow:${cap}`}
                className="inline-flex items-center rounded-md border border-foreground/10 bg-foreground/5 px-1.5 py-0.5 font-mono text-xs text-muted-foreground"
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
        {pingResult && pingResult.detectedClis.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1">
            <span className="font-mono text-xs text-muted-foreground">clis:</span>
            {pingResult.detectedClis.map((cli) => (
              <span
                key={`cli:${cli}`}
                className="inline-flex items-center rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs text-muted-foreground"
              >
                {cli}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </li>
  );
}

interface McpAndAuditSectionProps {
  readonly attachments: readonly McpAttachmentRecord[];
  readonly audit: readonly AuditEntry[];
  readonly onOpenAttachMcp: () => void;
}

function McpAndAuditSection({ attachments, audit, onOpenAttachMcp }: McpAndAuditSectionProps) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="flex min-w-0 flex-col gap-2">
        <div className="flex items-center justify-between gap-2 px-1">
          <h2 className="text-xs font-medium text-muted-foreground">MCP Ecosystem</h2>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11 rounded-full px-2.5 text-xs hover:bg-foreground/8 sm:h-7 sm:min-h-0"
            onClick={onOpenAttachMcp}
          >
            + Attach MCP
          </Button>
        </div>
        {attachments.length === 0 ? (
          <div className="rounded-xl border border-foreground/10 bg-card/60 p-4 shadow-sm backdrop-blur-md">
            <EmptyState title="No external MCP servers attached" className="p-4" />
          </div>
        ) : (
          <ul className="divide-y divide-foreground/8 overflow-hidden rounded-xl border border-foreground/10 bg-card/60 shadow-sm backdrop-blur-md">
            {attachments.map((mcp) => (
              <li
                key={mcp.id}
                className="flex flex-col gap-1.5 px-4 py-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span title={mcp.name} className="min-w-0 truncate font-medium text-foreground">
                    {mcp.name}
                  </span>
                  <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                    {mcp.toolsCount} tools
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <McpKindBadge kind={mcp.kind} />
                  <span className="font-mono text-muted-foreground">{mcp.transport}</span>
                </div>
                <span
                  title={mcp.commandOrUrl}
                  className="break-all font-mono text-muted-foreground/90"
                >
                  {mcp.commandOrUrl}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex min-w-0 flex-col gap-2">
        <h2 className="px-1 text-xs font-medium text-muted-foreground">Audit Log</h2>
        {audit.length === 0 ? (
          <div className="rounded-xl border border-foreground/10 bg-card/60 p-4 shadow-sm backdrop-blur-md">
            <EmptyState title="No audit events recorded yet" className="p-4" />
          </div>
        ) : (
          <ul className="max-h-72 divide-y divide-foreground/8 overflow-y-auto rounded-xl border border-foreground/10 bg-card/60 shadow-sm backdrop-blur-md">
            {audit.map((entry) => (
              <li
                key={entry.id}
                className="flex items-start justify-between gap-3 px-4 py-2.5 text-xs"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-mono font-medium text-foreground">{entry.kind}</span>
                  <span className="text-muted-foreground">{entry.summary}</span>
                </div>
                <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                  {formatShortTime(entry.ts)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function formatSshTargetMeta(host: SshHostRecord): string {
  if (!host.hostname) return "";
  const userPrefix = host.user ? `${host.user}@` : "";
  const portSuffix = host.port && host.port !== 22 ? `:${host.port}` : "";
  return `${userPrefix}${host.hostname}${portSuffix}`;
}

interface SshMachinesSectionProps {
  readonly hosts: readonly SshHostRecord[];
  readonly nodes: readonly MeshNodeRecord[];
  readonly loading: boolean;
  readonly loaded: boolean;
  readonly busyAction: string | null;
  readonly onRefresh: () => void;
  readonly onRegisterDevice: (host: SshHostRecord) => void;
  readonly onOpenBootstrap: (host: SshHostRecord) => void;
  readonly onOpenTerminal: (host: SshHostRecord) => void;
}

function SshMachinesSection({
  hosts,
  nodes,
  loading,
  loaded,
  busyAction,
  onRefresh,
  onRegisterDevice,
  onOpenBootstrap,
  onOpenTerminal,
}: SshMachinesSectionProps) {
  return (
    <section aria-label="SSH Machines" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-medium text-muted-foreground">
            SSH Machines (~/.ssh/config)
          </h2>
          {loaded ? (
            <span className="font-mono text-xs tabular-nums text-muted-foreground/75">
              {hosts.length}
            </span>
          ) : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Refresh SSH hosts"
          loading={loading}
          className="min-h-11 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
          onClick={onRefresh}
        >
          Refresh
        </Button>
      </div>

      {loading && !loaded ? (
        <div className="flex items-center justify-center rounded-xl border border-foreground/10 bg-card/60 p-5 shadow-sm backdrop-blur-md">
          <Spinner size="sm" label="Scanning SSH config hosts" />
        </div>
      ) : hosts.length === 0 ? (
        <div className="rounded-xl border border-foreground/10 bg-card/60 px-4 py-3 text-xs text-muted-foreground shadow-sm backdrop-blur-md">
          No SSH hosts discovered in ~/.ssh/config.
        </div>
      ) : (
        <ul className="divide-y divide-foreground/8 overflow-hidden rounded-xl border border-foreground/10 bg-card/60 shadow-sm backdrop-blur-md">
          {hosts.map((host) => {
            const targetMeta = formatSshTargetMeta(host);
            const alreadyRegistered = nodes.some(
              (node) =>
                node.endpoint === host.endpoint ||
                node.id.toLowerCase() === host.alias.toLowerCase(),
            );
            return (
              <li
                key={host.alias}
                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusDot
                      tone={alreadyRegistered ? "ok" : "muted"}
                      label={`SSH host ${host.alias}`}
                    />
                    <span className="truncate text-sm font-medium text-foreground">
                      {host.alias}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">{host.endpoint}</span>
                  </div>
                  {targetMeta ? (
                    <span className="truncate font-mono text-xs text-muted-foreground/85">
                      {targetMeta}
                    </span>
                  ) : null}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={alreadyRegistered}
                    loading={busyAction === `ssh-register:${host.alias}`}
                    className="min-h-11 rounded-full border-foreground/15 bg-card/50 px-3 text-xs hover:bg-foreground/8 sm:h-7 sm:min-h-0"
                    onClick={() => onRegisterDevice(host)}
                  >
                    {alreadyRegistered ? "Registered" : "Register Device"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Setup Script for ${host.alias}`}
                    className="min-h-11 rounded-full border-foreground/15 bg-card/50 px-3 text-xs hover:bg-foreground/8 sm:h-7 sm:min-h-0"
                    onClick={() => onOpenBootstrap(host)}
                  >
                    Setup Script
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={busyAction === `ssh-session:${host.alias}`}
                    className="min-h-11 rounded-full px-3 text-xs sm:h-7 sm:min-h-0"
                    onClick={() => onOpenTerminal(host)}
                  >
                    Open SSH Terminal
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const SAFETY_POSTURE_OPTIONS: readonly {
  readonly id: SafetyPosture;
  readonly label: string;
  readonly summary: string;
}[] = [
  {
    id: "paranoid",
    label: "Paranoid",
    summary: "Every cross-agent task requires explicit human approval.",
  },
  {
    id: "supervised",
    label: "Supervised",
    summary: "Honors per-task approval policy before remote execution.",
  },
  {
    id: "autonomous",
    label: "Autonomous",
    summary: "Auto-approves and executes on online capable mesh nodes.",
  },
];

interface SafetyPostureSectionProps {
  readonly posture: SafetyPosture;
  readonly loading: boolean;
  readonly busyAction: string | null;
  readonly onSelectPosture: (posture: SafetyPosture) => void;
}

function SafetyPostureSection({
  posture,
  loading,
  busyAction,
  onSelectPosture,
}: SafetyPostureSectionProps) {
  const activeMeta =
    SAFETY_POSTURE_OPTIONS.find((item) => item.id === posture) ?? SAFETY_POSTURE_OPTIONS[1];
  const isUpdating = busyAction?.startsWith("posture:") ?? false;

  return (
    <section
      aria-label="Safety Posture"
      className="flex flex-col gap-2.5 rounded-xl border border-foreground/10 bg-card/60 p-4 shadow-sm backdrop-blur-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-medium text-muted-foreground">Safety Posture</h2>
          <span
            className={cn(
              "rounded-full border px-2 py-0.5 font-mono text-xs font-medium",
              posture === "autonomous"
                ? "border-warn/30 bg-warn/12 text-warn"
                : "border-foreground/10 bg-foreground/5 text-muted-foreground",
            )}
          >
            {activeMeta?.label ?? posture}
          </span>
        </div>
        {loading || isUpdating ? <Spinner size="sm" label="Updating safety posture" /> : null}
      </div>

      <div
        role="group"
        aria-label="Safety posture"
        className="grid grid-cols-3 gap-1 rounded-lg border border-foreground/10 bg-foreground/5 p-1"
      >
        {SAFETY_POSTURE_OPTIONS.map((option) => {
          const active = posture === option.id;
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={active}
              disabled={isUpdating}
              onClick={() => {
                if (!active) onSelectPosture(option.id);
              }}
              className={cn(
                focusRing,
                "min-h-11 rounded-md px-2 text-xs font-medium transition-colors disabled:opacity-60 sm:h-8 sm:min-h-0",
                active
                  ? option.id === "autonomous"
                    ? "bg-warn/20 text-warn shadow-sm"
                    : "bg-card/95 text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      {activeMeta ? (
        <p
          className={cn(
            "text-xs",
            posture === "autonomous" ? "text-warn" : "text-muted-foreground",
          )}
        >
          {activeMeta.summary}
        </p>
      ) : null}
    </section>
  );
}

interface ConfigNotificationsFormProps {
  readonly data: ConfigResponse | null;
  readonly saving: boolean;
  readonly onSave: (request: ConfigUpdateRequest) => void;
}

function ConfigNotificationsForm({ data, saving, onSave }: ConfigNotificationsFormProps) {
  const initialNotif = data?.config.notifications;
  const hasStoredBearer = initialNotif?.webhookBearer === "***";
  const [webhookUrl, setWebhookUrl] = useState(initialNotif?.webhookUrl ?? "");
  const [bearerInput, setBearerInput] = useState("");
  const [clearBearer, setClearBearer] = useState(false);
  const [onBlocked, setOnBlocked] = useState(initialNotif?.onBlocked ?? true);
  const [onApproval, setOnApproval] = useState(initialNotif?.onApproval ?? true);
  const [onDone, setOnDone] = useState(initialNotif?.onDone ?? false);
  const [defaultMode, setDefaultMode] = useState<TerminalViewMode>(
    data?.config.terminal.defaultMode ?? "clean",
  );
  const [initLuaRaw, setInitLuaRaw] = useState(data?.initLuaRaw ?? "");
  const [initLuaDirty, setInitLuaDirty] = useState(false);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedBearer = bearerInput.trim();
    const resolvedBearer = clearBearer
      ? ""
      : trimmedBearer.length > 0
        ? trimmedBearer
        : hasStoredBearer
          ? "***"
          : "";
    onSave({
      config: {
        notifications: {
          webhookUrl: webhookUrl.trim(),
          webhookBearer: resolvedBearer,
          onBlocked,
          onApproval,
          onDone,
        },
        terminal: {
          defaultMode,
        },
      },
      ...(initLuaDirty ? { initLuaRaw } : {}),
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="config-webhook-url">Push Webhook / ntfy URL</Label>
          <Input
            id="config-webhook-url"
            value={webhookUrl}
            onChange={(event) => setWebhookUrl(event.target.value)}
            placeholder="https://ntfy.sh/my-vibemux-alerts"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="config-webhook-bearer">Webhook Bearer Token</Label>
            {hasStoredBearer && !clearBearer ? (
              <button
                type="button"
                onClick={() => {
                  setClearBearer(true);
                  setBearerInput("");
                }}
                className={cn(
                  focusRing,
                  "rounded-sm font-mono text-xs text-muted-foreground hover:text-destructive",
                )}
              >
                Clear secret
              </button>
            ) : null}
          </div>
          <Input
            id="config-webhook-bearer"
            type="password"
            value={bearerInput}
            onChange={(event) => {
              setBearerInput(event.target.value);
              if (clearBearer) setClearBearer(false);
            }}
            placeholder={
              hasStoredBearer && !clearBearer
                ? "Configured (***) — leave blank to keep"
                : "Optional Bearer token"
            }
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <Checkbox
            id="config-on-blocked"
            checked={onBlocked}
            onCheckedChange={(checked) => setOnBlocked(checked === true)}
          />
          <Label htmlFor="config-on-blocked" className="text-xs font-normal">
            On Blocked
          </Label>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id="config-on-approval"
            checked={onApproval}
            onCheckedChange={(checked) => setOnApproval(checked === true)}
          />
          <Label htmlFor="config-on-approval" className="text-xs font-normal">
            On Approval
          </Label>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id="config-on-done"
            checked={onDone}
            onCheckedChange={(checked) => setOnDone(checked === true)}
          />
          <Label htmlFor="config-on-done" className="text-xs font-normal">
            On Done
          </Label>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Label htmlFor="config-terminal-mode" className="text-xs text-muted-foreground">
            Default Terminal
          </Label>
          <Select
            id="config-terminal-mode"
            value={defaultMode}
            onChange={(event) => setDefaultMode(parseTerminalViewMode(event.target.value))}
            className="h-8 min-h-11 w-auto px-2 font-mono text-xs sm:min-h-8"
          >
            <option value="clean">clean</option>
            <option value="raw">raw</option>
            <option value="terminal">terminal</option>
          </Select>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor="config-init-lua">init.lua Configuration</Label>
          <span className="truncate font-mono text-xs text-muted-foreground">
            {data?.initLuaPath || "~/.vibemux/init.lua"} ·{" "}
            {data?.initLuaPresent ? "present" : "not created"}
          </span>
        </div>
        <Textarea
          id="config-init-lua"
          value={initLuaRaw}
          onChange={(event) => {
            setInitLuaRaw(event.target.value);
            setInitLuaDirty(true);
          }}
          placeholder={'vibemux.setup {\n  notifications = { onBlocked = true, onApproval = true },\n  terminal = { defaultMode = "clean" },\n}'}
          rows={4}
          className="font-mono text-xs"
        />
      </div>

      <div className="flex items-center justify-end gap-2">
        <Button
          type="submit"
          variant="primary"
          size="sm"
          className="min-h-11 rounded-full px-4 text-xs sm:min-h-8"
          loading={saving}
        >
          Save Config
        </Button>
      </div>
    </form>
  );
}

interface ConfigNotificationsSectionProps {
  readonly data: ConfigResponse | null;
  readonly revision: number;
  readonly loading: boolean;
  readonly error: string | null;
  readonly saving: boolean;
  readonly onReload: () => void;
  readonly onSave: (request: ConfigUpdateRequest) => void;
}

function ConfigNotificationsSection({
  data,
  revision,
  loading,
  error,
  saving,
  onReload,
  onSave,
}: ConfigNotificationsSectionProps) {
  return (
    <section
      aria-label="Notifications and Config"
      className="flex flex-col gap-3 rounded-xl border border-foreground/10 bg-card/60 p-4 shadow-sm backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-xs font-medium text-muted-foreground">
            Notifications &amp; init.lua Config
          </h2>
          {loading ? <Spinner size="sm" label="Loading daemon config" /> : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Reload config"
          className="min-h-11 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
          onClick={onReload}
        >
          Reload
        </Button>
      </div>

      {error ? (
        <Alert variant="destructive" className="py-2 text-xs">
          {error}
        </Alert>
      ) : null}

      <ConfigNotificationsForm key={revision} data={data} saving={saving} onSave={onSave} />
    </section>
  );
}

interface MeshNodesSectionProps {
  readonly nodes: readonly MeshNodeRecord[];
  readonly pingResultsById: Readonly<Record<string, NodePingResult>>;
  readonly pingLoading: boolean;
  readonly pingError: string | null;
  readonly pairPeerOpen: boolean;
  readonly pairPeerError: string | null;
  readonly screenErrorsById: Readonly<Record<string, string | null>>;
  readonly busyAction: string | null;
  readonly onTogglePairPeer: () => void;
  readonly onClosePairPeer: () => void;
  readonly onSubmitPairPeer: (request: PairPeerRequest) => Promise<boolean>;
  readonly onPingAll: () => void;
  readonly onResetUnrestricted: (node: MeshNodeRecord) => void;
  readonly onOpenBootstrap: (host: string, kind: NodeBootstrapKind) => void;
  readonly onOpenScreenPreview: (url: string, label: string) => void;
  readonly onSaveScreenUrl: (nodeId: string, vncUrl: string | null) => Promise<boolean>;
  readonly onClearScreenError: (nodeId: string) => void;
}

function MeshNodesSection({
  nodes,
  pingResultsById,
  pingLoading,
  pingError,
  pairPeerOpen,
  pairPeerError,
  screenErrorsById,
  busyAction,
  onTogglePairPeer,
  onClosePairPeer,
  onSubmitPairPeer,
  onPingAll,
  onResetUnrestricted,
  onOpenBootstrap,
  onOpenScreenPreview,
  onSaveScreenUrl,
  onClearScreenError,
}: MeshNodesSectionProps) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h2 className="text-xs font-medium text-muted-foreground">Mesh Nodes</h2>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={pairPeerOpen}
            className={cn(
              "min-h-11 rounded-full border-foreground/15 bg-card/50 px-3 text-xs hover:bg-foreground/8 sm:h-7 sm:min-h-0",
              pairPeerOpen && "border-foreground/20 bg-foreground/10 text-foreground",
            )}
            onClick={onTogglePairPeer}
          >
            Pair Peer Mac
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={nodes.length === 0}
            loading={pingLoading}
            className="min-h-11 rounded-full border-foreground/15 bg-card/50 px-3 text-xs hover:bg-foreground/8 sm:h-7 sm:min-h-0"
            onClick={onPingAll}
          >
            Ping All Nodes
          </Button>
        </div>
      </div>

      {pairPeerOpen ? (
        <PairPeerCollapsibleForm
          busy={busyAction === "pair-peer"}
          error={pairPeerError}
          onSubmit={onSubmitPairPeer}
          onClose={onClosePairPeer}
        />
      ) : null}

      {pingError ? (
        <Alert variant="destructive" className="py-2 text-xs">
          {pingError}
        </Alert>
      ) : null}

      {nodes.length === 0 ? (
        <div className="rounded-xl border border-foreground/10 bg-card/60 p-6 shadow-sm backdrop-blur-md">
          <EmptyState title="No mesh nodes registered yet" className="p-4" />
        </div>
      ) : (
        <ul className="divide-y divide-foreground/8 overflow-hidden rounded-xl border border-foreground/10 bg-card/60 shadow-sm backdrop-blur-md">
          {nodes.map((node) => {
            const pingResult = pingResultsById[node.id];
            const bootstrapHost = extractBootstrapHostAlias(node.endpoint, node.id);
            const bootstrapKind = inferBootstrapKindFromNodeKind(node.kind);
            return (
              <NodeRow
                key={node.id}
                node={node}
                {...(pingResult ? { pingResult } : {})}
                busy={busyAction === `node-unrestrict:${node.id}`}
                screenSaving={busyAction === `node-screen:${node.id}`}
                screenError={screenErrorsById[node.id] ?? null}
                onResetUnrestricted={() => onResetUnrestricted(node)}
                onOpenBootstrap={() => onOpenBootstrap(bootstrapHost, bootstrapKind)}
                onOpenScreenPreview={onOpenScreenPreview}
                onSaveScreenUrl={(vncUrl) => onSaveScreenUrl(node.id, vncUrl)}
                onClearScreenError={() => onClearScreenError(node.id)}
              />
            );
          })}
        </ul>
      )}
    </section>
  );
}

interface PanelMeshDialogsProps {
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly nodes: readonly MeshNodeRecord[];
  readonly registerNodeOpen: boolean;
  readonly dispatchOpen: boolean;
  readonly attachMcpOpen: boolean;
  readonly bootstrapTarget: { readonly host: string; readonly kind: NodeBootstrapKind } | null;
  readonly onRegisterNodeOpenChange: (open: boolean) => void;
  readonly onDispatchOpenChange: (open: boolean) => void;
  readonly onAttachMcpOpenChange: (open: boolean) => void;
  readonly onChangeBootstrapKind: (host: string, kind: NodeBootstrapKind) => void;
  readonly onCloseBootstrap: () => void;
}

function PanelMeshDialogs({
  state,
  store,
  nodes,
  registerNodeOpen,
  dispatchOpen,
  attachMcpOpen,
  bootstrapTarget,
  onRegisterNodeOpenChange,
  onDispatchOpenChange,
  onAttachMcpOpenChange,
  onChangeBootstrapKind,
  onCloseBootstrap,
}: PanelMeshDialogsProps) {
  return (
    <>
      <RegisterNodeDialog
        open={registerNodeOpen}
        onOpenChange={onRegisterNodeOpenChange}
        busy={state.busyAction === "add-node"}
        onSubmit={async (payload) => {
          const res = await store.runAction(
            "add-node",
            "/api/nodes",
            payload,
            `Registered node ${String(payload.name)}`,
          );
          return res.ok;
        }}
      />

      <DispatchTaskDialog
        open={dispatchOpen}
        onOpenChange={onDispatchOpenChange}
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

      <AttachMcpDialog
        open={attachMcpOpen}
        onOpenChange={onAttachMcpOpenChange}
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

      {bootstrapTarget ? (
        <BootstrapScriptDialog
          key={`${bootstrapTarget.host}:${bootstrapTarget.kind}`}
          open={bootstrapTarget !== null}
          host={bootstrapTarget.host}
          kind={bootstrapTarget.kind}
          script={state.bootstrapScript}
          loading={state.bootstrapScriptLoading}
          error={state.bootstrapScriptError}
          onChangeKind={(nextKind) => onChangeBootstrapKind(bootstrapTarget.host, nextKind)}
          onOpenChange={(open) => {
            if (!open) onCloseBootstrap();
          }}
        />
      ) : null}
    </>
  );
}

interface PanelMeshHeaderProps {
  readonly onlineCount: number;
  readonly totalNodes: number;
  readonly pendingCount: number;
  readonly mcpCount: number;
  readonly vaultItemsCount: number | null;
  readonly onOpenRegisterNode: () => void;
  readonly onOpenDispatch: () => void;
}

function PanelMeshHeader({
  onlineCount,
  totalNodes,
  pendingCount,
  mcpCount,
  vaultItemsCount,
  onOpenRegisterNode,
  onOpenDispatch,
}: PanelMeshHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-foreground/8 pb-4">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-base font-semibold tracking-tight text-foreground">
          Mesh &amp; Approvals
        </h1>
        <p className="font-mono text-xs text-muted-foreground">
          {onlineCount}/{totalNodes} nodes online · {pendingCount} pending approvals · {mcpCount} MCP
          {vaultItemsCount !== null ? ` · Vault ${vaultItemsCount} items` : ""}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 rounded-full border-foreground/15 bg-card/50 hover:bg-foreground/8 sm:min-h-8"
          onClick={onOpenRegisterNode}
        >
          + Register Node
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          className="min-h-11 rounded-full px-4 sm:min-h-8"
          onClick={onOpenDispatch}
        >
          Dispatch Task
        </Button>
      </div>
    </div>
  );
}

function PanelMeshOpsSections({
  state,
  store,
  attachments,
  audit,
  onOpenAttachMcp,
}: {
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly attachments: readonly McpAttachmentRecord[];
  readonly audit: readonly AuditEntry[];
  readonly onOpenAttachMcp: () => void;
}) {
  return (
    <>
      <McpUpstreamsSection
        upstreams={state.mcpUpstreams}
        loading={state.mcpUpstreamsLoading}
        busyAction={state.busyAction}
        onRefresh={() => {
          void store.loadMcpUpstreams();
        }}
        onRegister={async (input) => (await store.registerMcpUpstream(input)).ok}
        onRemove={(name) => {
          void store.removeMcpUpstream(name);
        }}
      />

      <RexSessionsSection
        status={state.rexStatus}
        sessions={state.rexSessions}
        loading={state.rexLoading}
        loaded={state.rexLoaded}
        error={state.rexError}
        busyAction={state.busyAction}
        onRefresh={() => {
          void store.loadRexSessions();
        }}
        onCaptureBlock={(blockId, lines) => store.captureRexBlock(blockId, lines)}
        onSendBlock={(blockId, text, submit) => store.sendToRexBlock(blockId, text, submit)}
      />

      <McpAndAuditSection
        attachments={attachments}
        audit={audit}
        onOpenAttachMcp={onOpenAttachMcp}
      />
    </>
  );
}

function PanelMeshTopControls({
  state,
  store,
  localNode,
  onOpenScreenPreview,
}: {
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly localNode: MeshNodeRecord | undefined;
  readonly onOpenScreenPreview: (url: string, label: string) => void;
}) {
  const keepAwake = state.snapshot.connected ? state.snapshot.keepAwake : undefined;
  return (
    <>
      <RemoteScreenControlSection
        status={state.remoteStatus}
        loading={state.remoteStatusLoading}
        loaded={state.remoteStatusLoaded}
        error={state.remoteStatusError}
        {...(keepAwake ? { keepAwake } : {})}
        keepAwakeBusy={state.busyAction === "keep-awake"}
        localNodeScreenUrl={localNode?.vncUrl ?? null}
        savingLocalScreen={state.busyAction === "node-screen:local"}
        onRefresh={() => {
          void store.loadRemoteStatus();
        }}
        onToggleKeepAwake={(enabled) => {
          void store.setKeepAwakeEnabled(enabled);
        }}
        onOpenScreenPreview={onOpenScreenPreview}
        {...(localNode
          ? {
              onSaveLocalScreenUrl: async (vncUrl: string) => {
                const outcome = await store.setNodeScreenUrl("local", vncUrl);
                if (outcome.ok) void store.loadRemoteStatus();
                return outcome.ok;
              },
            }
          : {})}
      />

      <SafetyPostureSection
        posture={state.posture}
        loading={state.postureLoading}
        busyAction={state.busyAction}
        onSelectPosture={(nextPosture) => {
          void store.setSafetyPosture(nextPosture);
        }}
      />
    </>
  );
}

export function PanelMesh({ state, store, onOpenSession }: PanelMeshProps) {
  const [registerNodeOpen, setRegisterNodeOpen] = useState(false);
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [attachMcpOpen, setAttachMcpOpen] = useState(false);
  const [pairPeerOpen, setPairPeerOpen] = useState(false);
  const [screenPreview, setScreenPreview] = useState<{
    readonly url: string;
    readonly label: string;
  } | null>(null);
  const [bootstrapTarget, setBootstrapTarget] = useState<{
    readonly host: string;
    readonly kind: NodeBootstrapKind;
  } | null>(null);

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

  function openBootstrapScript(host: string, kind: NodeBootstrapKind) {
    setBootstrapTarget({ host, kind });
    void store.loadNodeBootstrapScript(host, kind);
  }

  const { nodes, tasks, mcpAttachments, audit } = state.snapshot;
  const localNode = nodes.find((n) => n.id === "local");
  const onlineCount = nodes.filter((n) => n.online).length;
  const pendingTasks = tasks
    .filter((t) => isTaskPendingApproval(t))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const otherTasks = tasks
    .filter((t) => !isTaskPendingApproval(t))
    .sort((a, b) => b.updatedAt - a.updatedAt);

  function renderTaskRow(task: BridgeTaskRecord) {
    return (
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
    );
  }

  return (
    <div
      className={cn(
        "min-h-0 min-w-0 flex-1 overflow-hidden",
        screenPreview
          ? "grid grid-cols-1 divide-y divide-foreground/8 lg:grid-cols-2 lg:divide-x lg:divide-y-0"
          : "flex flex-col",
      )}
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-6">
          <PanelMeshHeader
            onlineCount={onlineCount}
            totalNodes={nodes.length}
            pendingCount={pendingTasks.length}
            mcpCount={mcpAttachments.length}
            vaultItemsCount={state.vaultStatus?.available ? state.vaultStatus.itemCount : null}
            onOpenRegisterNode={() => setRegisterNodeOpen(true)}
            onOpenDispatch={() => setDispatchOpen(true)}
          />

          <PanelMeshTopControls
            state={state}
            store={store}
            localNode={localNode}
            onOpenScreenPreview={(url, label) => {
              setScreenPreview({ url, label });
              store.openPreview({ url, label });
            }}
          />

        {pendingTasks.length > 0 ? (
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-xs font-medium text-warn">
                Pending Human Approvals ({pendingTasks.length})
              </h2>
            </div>
            <ul className="divide-y divide-warn/20 overflow-hidden rounded-xl border border-warn/30 bg-warn/5 shadow-sm backdrop-blur-md">
              {pendingTasks.map(renderTaskRow)}
            </ul>
          </section>
        ) : null}

        <SshMachinesSection
          hosts={state.sshHosts}
          nodes={nodes}
          loading={state.sshHostsLoading}
          loaded={state.sshHostsLoaded}
          busyAction={state.busyAction}
          onRefresh={() => {
            void store.loadSshHosts();
          }}
          onRegisterDevice={(host) => {
            void store.runAction(
              `ssh-register:${host.alias}`,
              "/api/nodes",
              {
                id: host.alias,
                name: host.alias,
                kind: "LinuxVps",
                endpoint: host.endpoint,
                capabilities: ["shell"],
                allowedCapabilities: ["shell"],
              },
              `Registered SSH device ${host.alias}`,
            );
          }}
          onOpenBootstrap={(host) => {
            openBootstrapScript(host.alias, "LinuxVps");
          }}
          onOpenTerminal={(host) => {
            void (async () => {
              const outcome = await store.openSshSession(host.alias);
              if (outcome.ok) {
                onOpenSession?.(outcome.project.id, outcome.session.id);
              }
            })();
          }}
        />

        <MeshNodesSection
          nodes={nodes}
          pingResultsById={state.nodePingResultsById}
          pingLoading={state.nodePingLoading}
          pingError={state.nodePingError}
          pairPeerOpen={pairPeerOpen}
          pairPeerError={state.pairPeerError}
          screenErrorsById={state.nodeScreenErrorById}
          busyAction={state.busyAction}
          onTogglePairPeer={() => setPairPeerOpen((prev) => !prev)}
          onClosePairPeer={() => setPairPeerOpen(false)}
          onSubmitPairPeer={async (request) => {
            const outcome = await store.pairPeerNode(request);
            return outcome.ok;
          }}
          onPingAll={() => {
            void store.pingNodes();
          }}
          onResetUnrestricted={(node) => {
            void store.runAction(
              `node-unrestrict:${node.id}`,
              `/api/nodes/${encodeURIComponent(node.id)}/policy`,
              { allowedCapabilities: null },
              `Reset ${node.name} to unrestricted capabilities`,
            );
          }}
          onOpenBootstrap={openBootstrapScript}
          onOpenScreenPreview={(url, label) => {
            setScreenPreview({ url, label });
            store.openPreview({ url, label });
          }}
          onSaveScreenUrl={async (nodeId, vncUrl) => {
            const outcome = await store.setNodeScreenUrl(nodeId, vncUrl);
            return outcome.ok;
          }}
          onClearScreenError={(nodeId) => store.clearNodeScreenError(nodeId)}
        />

        {otherTasks.length > 0 ? (
          <section className="flex flex-col gap-2">
            <h2 className="px-1 text-xs font-medium text-muted-foreground">Recent Bridge Tasks</h2>
            <ul className="divide-y divide-foreground/8 overflow-hidden rounded-xl border border-foreground/10 bg-card/60 shadow-sm backdrop-blur-md">
              {otherTasks.map(renderTaskRow)}
            </ul>
          </section>
        ) : null}

        <ConfigNotificationsSection
          data={state.configData}
          revision={state.configRevision}
          loading={state.configLoading}
          error={state.configError}
          saving={state.busyAction === "save-config"}
          onReload={() => {
            void store.loadConfig();
          }}
          onSave={(request) => {
            void store.saveConfig(request);
          }}
        />

        <PanelMeshOpsSections
          state={state}
          store={store}
          attachments={mcpAttachments}
          audit={audit}
          onOpenAttachMcp={() => setAttachMcpOpen(true)}
        />
        </div>
      </div>

      {screenPreview ? (
        <WebPreviewPane
          url={screenPreview.url}
          label={screenPreview.label}
          detectedUrls={EMPTY_PREVIEW_URLS}
          previewSession={state.previewSession}
          onEnsurePreviewSession={store.ensurePreviewSession}
          onChangeUrl={(nextUrl, nextLabel) => {
            setScreenPreview((prev) =>
              prev ? { url: nextUrl, label: nextLabel ?? prev.label } : { url: nextUrl, label: nextLabel ?? "Remote Screen" },
            );
            store.setPreviewUrl(nextUrl, nextLabel);
          }}
          onClose={() => {
            setScreenPreview(null);
            store.closePreview();
          }}
        />
      ) : null}

      <PanelMeshDialogs
        state={state}
        store={store}
        nodes={nodes}
        registerNodeOpen={registerNodeOpen}
        dispatchOpen={dispatchOpen}
        attachMcpOpen={attachMcpOpen}
        bootstrapTarget={bootstrapTarget}
        onRegisterNodeOpenChange={setRegisterNodeOpen}
        onDispatchOpenChange={setDispatchOpen}
        onAttachMcpOpenChange={setAttachMcpOpen}
        onChangeBootstrapKind={openBootstrapScript}
        onCloseBootstrap={() => {
          setBootstrapTarget(null);
          store.clearNodeBootstrapScript();
        }}
      />
    </div>
  );
}
