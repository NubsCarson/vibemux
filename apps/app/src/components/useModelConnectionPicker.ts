// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { useCallback, useRef, useState } from "react";
import type { ControlPlaneTransport, ModelConnectionChoice } from "../types.ts";

export type LoadModelConnections = NonNullable<ControlPlaneTransport["fetchModelConnections"]>;

export function useModelConnectionPicker(load: LoadModelConnections) {
  const [choices, setChoices] = useState<readonly ModelConnectionChoice[] | null | undefined>(undefined);
  const [value, setValue] = useState("");
  const reqIdRef = useRef(0);

  const refresh = useCallback(() => {
    const reqId = reqIdRef.current + 1;
    reqIdRef.current = reqId;
    setChoices(undefined);
    setValue("");
    void load().then(
      (result) => {
        if (reqIdRef.current === reqId) setChoices(result);
      },
      () => {
        if (reqIdRef.current === reqId) setChoices(null);
      },
    );
  }, [load]);

  return { choices, value, setValue, refresh };
}
