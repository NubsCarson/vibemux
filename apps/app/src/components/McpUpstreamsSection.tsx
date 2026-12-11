// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, Dialog, DialogClose, DialogContent, DialogTitle, EmptyState, Input, Label, Spinner } from "@repo/ui";
import { type FormEvent, useState } from "react";
import {
  type McpUpstreamAuthType,
  type McpUpstreamPublicRecord,
  type McpUpstreamRegisterInput,
  normalizeMcpUpstreamAuthType,
} from "../types.ts";
import { Select, StatusDot } from "./StatusPrimitives.tsx";

export interface McpUpstreamsSectionProps {
  readonly upstreams: readonly McpUpstreamPublicRecord[];
  readonly loading: boolean;
  readonly busyAction: string | null;
  readonly onRefresh: () => void;
  readonly onRegister: (input: McpUpstreamRegisterInput) => Promise<boolean>;
  readonly onRemove: (name: string) => void;
}

interface AddMcpUpstreamDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly busy: boolean;
  readonly onSubmit: (input: McpUpstreamRegisterInput) => Promise<boolean>;
}

function AddMcpUpstreamDialog({
  open,
  onOpenChange,
  busy,
  onSubmit,
}: AddMcpUpstreamDialogProps) {
  const [name, setName] = useState("");
  const [targetUrl, setTargetUrl] = useState("");
  const [authType, setAuthType] = useState<McpUpstreamAuthType>("bearer");
  const [headerName, setHeaderName] = useState("");
  const [token, setToken] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanName = name.trim();
    const cleanUrl = targetUrl.trim();
    if (!cleanName || !cleanUrl) return;
    const cleanHeader = headerName.trim();
    const cleanToken = token.trim();
    const ok = await onSubmit({
      name: cleanName,
      targetUrl: cleanUrl,
      authType,
      ...(cleanHeader ? { headerName: cleanHeader } : {}),
      ...(authType !== "none" && cleanToken ? { token: cleanToken } : {}),
    });
    setToken("");
    if (ok) {
      setName("");
      setTargetUrl("");
      setHeaderName("");
      setAuthType("bearer");
      onOpenChange(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setToken("");
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-w-md rounded-xl border-foreground/10 bg-popover/90 shadow-lg backdrop-blur-xl">
        <DialogTitle>Register MCP Upstream</DialogTitle>
        <p className="text-xs text-muted-foreground">
          Credentials stay sealed in the daemon vault (0600) and are injected server-side via the
          local proxy. Never exposed to agent environments.
        </p>
        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="flex flex-col gap-3"
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-upstream-name">Upstream name</Label>
            <Input
              id="mcp-upstream-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="linear"
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-upstream-url">Target HTTP URL</Label>
            <Input
              id="mcp-upstream-url"
              value={targetUrl}
              onChange={(event) => setTargetUrl(event.target.value)}
              placeholder="https://mcp.example.com/mcp"
              required
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mcp-upstream-auth">Auth mode</Label>
              <Select
                id="mcp-upstream-auth"
                value={authType}
                onChange={(event) => setAuthType(normalizeMcpUpstreamAuthType(event.target.value))}
              >
                <option value="bearer">bearer</option>
                <option value="oauth">oauth</option>
                <option value="header">header</option>
                <option value="none">none</option>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mcp-upstream-header">Header name</Label>
              <Input
                id="mcp-upstream-header"
                value={headerName}
                onChange={(event) => setHeaderName(event.target.value)}
                placeholder={authType === "header" ? "X-API-Key" : "Authorization"}
              />
            </div>
          </div>
          {authType !== "none" ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mcp-upstream-token">Write-only credential (never displayed)</Label>
              <Input
                id="mcp-upstream-token"
                type="password"
                autoComplete="new-password"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="Paste token (sealed server-side)"
              />
            </div>
          ) : null}
          <div className="flex items-center justify-end gap-2 pt-1">
            <DialogClose asChild>
              <Button type="button" variant="ghost" size="sm">
                Cancel
              </Button>
            </DialogClose>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={busy}
              disabled={!name.trim() || !targetUrl.trim()}
            >
              Register Upstream
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function McpUpstreamsSection({
  upstreams,
  loading,
  busyAction,
  onRefresh,
  onRegister,
  onRemove,
}: McpUpstreamsSectionProps) {
  const [addOpen, setAddOpen] = useState(false);
  const [copiedName, setCopiedName] = useState<string | null>(null);

  function copyProxyUrl(upstream: McpUpstreamPublicRecord) {
    const value = upstream.proxyUrl || upstream.proxyPath;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value).then(
        () => {
          setCopiedName(upstream.name);
        },
        () => undefined,
      );
    }
  }

  return (
    <section
      aria-label="Centralized MCP Upstreams"
      data-testid="mcp-upstreams-section"
      className="flex min-w-0 flex-col gap-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-medium text-muted-foreground">
            Centralized MCP Auth Proxy
          </h2>
          <span className="font-mono text-xs tabular-nums text-muted-foreground/75">
            {upstreams.length}
          </span>
          {loading ? <Spinner size="sm" label="Loading MCP upstreams" /> : null}
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Refresh MCP upstreams"
            className="min-h-11 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
            disabled={loading}
            onClick={onRefresh}
          >
            Refresh
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Add MCP upstream"
            className="min-h-11 rounded-full px-2.5 text-xs hover:bg-foreground/8 sm:h-7 sm:min-h-0"
            onClick={() => setAddOpen(true)}
          >
            + Add Upstream
          </Button>
        </div>
      </div>

      {upstreams.length === 0 ? (
        <div className="rounded-xl border border-foreground/10 bg-card/60 p-4 shadow-sm backdrop-blur-md">
          <EmptyState title="No centralized MCP upstreams registered" className="p-4" />
        </div>
      ) : (
        <ul className="divide-y divide-foreground/8 overflow-hidden rounded-xl border border-foreground/10 bg-card/60 shadow-sm backdrop-blur-md">
          {upstreams.map((upstream) => {
            const removing = busyAction === `remove-mcp-upstream:${upstream.name}`;
            const secretBadge = upstream.hasSecret
              ? (upstream.secretRedacted ?? "Sealed")
              : "No secret";
            return (
              <li key={upstream.name} className="flex flex-col gap-1.5 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <StatusDot
                      tone={upstream.enabled ? "ok" : "muted"}
                      label={upstream.enabled ? "Upstream enabled" : "Upstream disabled"}
                    />
                    <span className="truncate font-mono font-semibold text-foreground">
                      {upstream.name}
                    </span>
                    <span className="rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-muted-foreground">
                      {upstream.authType}
                    </span>
                    <span
                      title="Server-side secret status (redacted metadata only)"
                      className="rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-muted-foreground"
                    >
                      {secretBadge}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {upstream.requestCount} req
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Copy proxy URL for ${upstream.name}`}
                      className="min-h-9 rounded-full px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-6 sm:min-h-0"
                      onClick={() => copyProxyUrl(upstream)}
                    >
                      {copiedName === upstream.name ? "Copied" : "Copy Proxy"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove MCP upstream ${upstream.name}`}
                      loading={removing}
                      className="min-h-9 rounded-full px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-destructive sm:h-6 sm:min-h-0"
                      onClick={() => onRemove(upstream.name)}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-muted-foreground">
                  <span className="break-all">Proxy: {upstream.proxyUrl || upstream.proxyPath}</span>
                  <span className="break-all opacity-80">Target: {upstream.targetUrl}</span>
                  {upstream.headerName ? (
                    <span className="opacity-75">Header: {upstream.headerName}</span>
                  ) : null}
                  {upstream.customHeaderNames.length > 0 ? (
                    <span className="opacity-75">
                      +{upstream.customHeaderNames.join(", ")}
                    </span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <AddMcpUpstreamDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        busy={busyAction === "register-mcp-upstream"}
        onSubmit={onRegister}
      />
    </section>
  );
}
