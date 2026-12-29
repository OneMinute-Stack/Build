import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createDeviceAgent, type DeviceControl } from "../services/deviceAgent";

export function useDeviceAgent(workspace: string, reveal: (foreground: boolean) => void, finish: (taken: boolean) => void) {
  const [control, setControl] = useState<DeviceControl | null>(null);
  const callbacks = useRef({ reveal, finish });
  callbacks.current = { reveal, finish };
  const actions = useMemo(() => createDeviceAgent(workspace, (next, foreground) => {
    setControl(next);
    callbacks.current.reveal(foreground);
  }, taken => {
    setControl(null);
    callbacks.current.finish(taken);
  }), [workspace]);
  useLayoutEffect(() => () => actions.takeOver(), [actions]);
  return { control, ...actions };
}
