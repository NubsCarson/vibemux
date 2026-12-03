// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Label } from "@repo/ui";
import type { useModelConnectionPicker } from "./useModelConnectionPicker.ts";
import { Select } from "./StatusPrimitives.tsx";

export function ModelConnectionPicker({ id, picker, defaultName }: {
  readonly id: string;
  readonly picker: ReturnType<typeof useModelConnectionPicker>;
  readonly defaultName: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>Model connection</Label>
      <Select id={id} value={picker.value} onChange={(event) => picker.setValue(event.target.value)}>
        <option value="">{defaultName}</option>
        {picker.choices?.map(({ id: connectionId, name, modelId }) => (
          <option key={connectionId} value={connectionId}>{name} · {modelId}</option>
        ))}
      </Select>
      {picker.choices === undefined ? <span role="status" className="text-xs text-muted-foreground">Loading connections…</span> : null}
      {picker.choices === null ? <button type="button" className="text-left text-xs underline" onClick={picker.refresh}>Retry loading connections</button> : null}
    </div>
  );
}
