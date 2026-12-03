// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, Dialog, DialogClose, DialogContent, DialogTitle, Input, Label } from "@repo/ui";
import { type FormEvent, useState } from "react";
import {
  type ConnectedSnapshot,
  type PermissionMode,
  normalizePermissionMode,
} from "../types.ts";
import { Select } from "./StatusPrimitives.tsx";
import { ModelConnectionPicker } from "./ModelConnectionPicker.tsx";
import { type LoadModelConnections, useModelConnectionPicker } from "./useModelConnectionPicker.ts";

export interface SpawnSubAgentDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly snapshot: ConnectedSnapshot;
  readonly busy: boolean;
  readonly loadModelConnections: LoadModelConnections;
  readonly onSubmit: (
    harness: string,
    permissionMode: PermissionMode,
    accountId: string,
    worktreePath: string,
    modelConnectionId?: string,
  ) => Promise<boolean>;
}

export function SpawnSubAgentDialog({
  open,
  onOpenChange,
  snapshot,
  busy,
  loadModelConnections,
  onSubmit,
}: SpawnSubAgentDialogProps) {
  const [harness, setHarness] = useState("codex");
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("supervised");
  const [accountId, setAccountId] = useState("");
  const [worktreePath, setWorktreePath] = useState("");

  const picker = useModelConnectionPicker(loadModelConnections);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ok = await onSubmit(harness, permissionMode, harness === "opencode" ? "" : accountId, worktreePath.trim(), harness === "opencode" ? picker.value || undefined : undefined);
    if (ok) {
      setWorktreePath("");
      onOpenChange(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md rounded-xl border-foreground/10 bg-popover/85 shadow-lg backdrop-blur-xl">
        <DialogTitle>Spawn Sub-Agent</DialogTitle>
        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="flex flex-col gap-3.5"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="spawn-harness">Harness</Label>
              <Select
                id="spawn-harness"
                value={harness}
                onChange={(event) => { setHarness(event.target.value); if (event.target.value === "opencode") picker.refresh(); }}
              >
                <option value="claude">claude</option>
                <option value="codex">codex</option>
                <option value="agy">agy</option>
                <option value="opencode">OpenCode</option>
                <option value="shell">shell</option>
                <option value="docker">docker</option>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="spawn-permission-mode">Permission mode</Label>
              <Select
                id="spawn-permission-mode"
                value={permissionMode}
                onChange={(event) => setPermissionMode(normalizePermissionMode(event.target.value))}
              >
                <option value="supervised">supervised</option>
                <option value="auto-edits">auto-edits</option>
                <option value="full-access">full-access</option>
                <option value="plan">plan</option>
              </Select>
            </div>
          </div>

          {harness === "opencode" ? <ModelConnectionPicker id="spawn-model-connection" picker={picker} defaultName="Project default" /> : <div className="flex flex-col gap-1.5">
            <Label htmlFor="spawn-account">Account</Label>
            <Select
              id="spawn-account"
              value={accountId}
              onChange={(event) => setAccountId(event.target.value)}
            >
              <option value="">Auto-routed</option>
              {snapshot.accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.label} ({acc.provider})
                </option>
              ))}
            </Select>
          </div>}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="spawn-worktree">Worktree path</Label>
            <Input
              id="spawn-worktree"
              value={worktreePath}
              onChange={(event) => setWorktreePath(event.target.value)}
              placeholder="Optional isolated git worktree"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <DialogClose asChild>
              <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="primary" size="sm" className="min-h-11 sm:min-h-8" loading={busy}>
              Launch Sub-Agent
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
