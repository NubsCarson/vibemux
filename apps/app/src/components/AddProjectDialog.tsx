// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, Dialog, DialogClose, DialogContent, DialogTitle, Input, Label } from "@repo/ui";
import { type FormEvent, useState } from "react";
import { Select } from "./StatusPrimitives.tsx";
import { ModelConnectionPicker } from "./ModelConnectionPicker.tsx";
import { type LoadModelConnections, useModelConnectionPicker } from "./useModelConnectionPicker.ts";

export interface AddProjectDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly busy: boolean;
  readonly loadModelConnections: LoadModelConnections;
  readonly onSubmit: (name: string, rootPath: string, harness: string, modelConnectionId?: string) => Promise<boolean>;
}

export function AddProjectDialog({ open, onOpenChange, busy, loadModelConnections, onSubmit }: AddProjectDialogProps) {
  const [name, setName] = useState("");
  const [rootPath, setRootPath] = useState("");
  const [harness, setHarness] = useState("claude");

  const picker = useModelConnectionPicker(loadModelConnections);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || !rootPath.trim()) return;
    const ok = await onSubmit(name.trim(), rootPath.trim(), harness, harness === "opencode" ? picker.value || undefined : undefined);
    if (ok) {
      setName("");
      setRootPath("");
      onOpenChange(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md rounded-xl border-foreground/10 bg-popover/85 shadow-lg backdrop-blur-xl">
        <DialogTitle>New Project</DialogTitle>
        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="flex flex-col gap-3.5"
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="add-project-name">Project name</Label>
            <Input
              id="add-project-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="vibemux"
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="add-project-root">Repository path</Label>
            <Input
              id="add-project-root"
              value={rootPath}
              onChange={(event) => setRootPath(event.target.value)}
              placeholder="/Users/dev/repos/vibemux"
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="add-project-harness">Root harness</Label>
            <Select
              id="add-project-harness"
              value={harness}
              onChange={(event) => { setHarness(event.target.value); if (event.target.value === "opencode") picker.refresh(); }}
            >
              <option value="claude">claude</option>
              <option value="codex">codex</option>
              <option value="agy">agy</option>
              <option value="opencode">OpenCode</option>
              <option value="shell">shell</option>
            </Select>
          </div>
          {harness === "opencode" ? <ModelConnectionPicker id="project-model-connection" picker={picker} defaultName="OpenCode default" /> : null}
          <div className="flex items-center justify-end gap-2 pt-1">
            <DialogClose asChild>
              <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="primary" size="sm" className="min-h-11 sm:min-h-8" loading={busy}>
              Create Project
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
