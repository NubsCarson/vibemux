// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { useState } from "react";
import type { ControlPlaneTransport, ModelConnectionChoice } from "../types.ts";

export type LoadModelConnections = NonNullable<ControlPlaneTransport["fetchModelConnections"]>;

export function useModelConnectionPicker(load: LoadModelConnections) {
  const [choices, setChoices] = useState<readonly ModelConnectionChoice[] | null | undefined>(undefined);
  const [value, setValue] = useState("");
  function refresh() {
    setChoices(undefined);
    setValue("");
    void load().then(setChoices, () => setChoices(null));
  }
  return { choices, value, setValue, refresh };
}
