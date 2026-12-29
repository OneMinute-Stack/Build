import { phonePlatforms, type Platform } from "../services/phoneEngine";
import { useCallback, useEffect, useRef, useState } from "react";
import { listVirtualDevices, virtualDevice, type VirtualModel, type VirtualAction, type VirtualState, type DeviceProgress } from "../services/virtualDevice";

// Switching windows for a moment should not interrupt the picture.
const hiddenDelay = 30_000;

/** False once the window has been covered or minimised for a while, so the device can stop streaming. */
export function useWatching() {
  const [watching, setWatching] = useState(true);
  useEffect(() => {
    let timer: number | undefined;
    const update = () => {
      window.clearTimeout(timer);
      if (document.hidden) timer = window.setTimeout(() => setWatching(false), hiddenDelay);
      else setWatching(true);
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return watching;
}

export function useVirtualDevice(platform: Platform, active: boolean, watching: boolean, requested?: string) {
  const [saved, setSaved] = useState<VirtualModel[]>([]);
  const [id, setId] = useState<string>();
  const model = saved.find(item => item.id === id);
  const [result, setResult] = useState<VirtualState>();
  const [progress, setProgress] = useState<DeviceProgress>();
  const [error, setError] = useState("");
  const [lastAction, setLastAction] = useState<VirtualAction>("check");
  const pending = useRef(false);

  useEffect(() => {
    if (!phonePlatforms.includes(platform) || id !== undefined) return;
    let cancelled = false;
    listVirtualDevices(platform).then(items => {
      if (cancelled) return;
      setSaved(items);
      setId(requested ?? items[0]?.id ?? "");
    }, cause => {
      if (!cancelled) setError(String(cause));
    });
    return () => { cancelled = true; };
  }, [platform, id, requested]);

  const run = useCallback(async (action: VirtualAction, create?: VirtualModel) => {
    if (pending.current || id === undefined) return;
    const target = create?.id ?? id;
    const os = platform === "ios" ? "iOS" : "Android";
    const name = create?.name ?? model?.name ?? os;
    const labels = {
      check: "Checking " + os + " setup", preview: "Opening " + name, accept: "Preparing Android", install: "Preparing " + os,
      start: "Starting " + name, stop: "Stopping " + name, restart: "Restarting " + name, delete: "Deleting " + name,
    };
    pending.current = true;
    setProgress({ label: labels[action] });
    setError("");
    setLastAction(action);
    if (action !== "check" && action !== "preview") setResult(undefined);
    try {
      let state = await virtualDevice(platform, action, target, setProgress);
      if (state.state === "asleep") {
        setResult(undefined);
        setLastAction("start");
        setProgress({ label: labels.start });
        state = await virtualDevice(platform, "start", target, setProgress);
      }
      if (state.state === "deleted") {
        setSaved(items => items.filter(item => item.id !== target));
        setId("");
        return;
      }
      if (create && state.state === "running") {
        setSaved(items => [...items.filter(item => item.id !== target), create]);
        setId(target);
      }
      setResult(state);
    } catch (cause) {
      setResult(undefined);
      setError(String(cause));
      if (create) {
        const items = await listVirtualDevices(platform).catch(() => null);
        if (items) setSaved(items);
      }
    } finally {
      pending.current = false;
      setProgress(undefined);
    }
  }, [id, model, platform]);

  // A preview can arrive during an existing setup check. Finish that check
  // before changing models, then open the requested one exactly once.
  const waiting = !!requested && !!progress && (id !== requested || lastAction !== "preview");
  useEffect(() => {
    if (!active || !watching || id === undefined || waiting) return;
    if (requested && requested !== id) {
      setError("");
      setResult(undefined);
      setId(requested);
      return;
    }
    void run(requested ? "preview" : "check");
  }, [active, watching, id, run, requested, waiting]);

  function select(target: string) {
    if (pending.current || target === id) return;
    setError("");
    setResult(undefined);
    setId(target);
  }

  const session = result?.state === "running" ? result : null;
  return { platform, saved, model, select, result, session, progress, error, lastAction, canDelete: !!model && !progress, run };
}

export type VirtualDevice = ReturnType<typeof useVirtualDevice>;
