import { useEffect, useState } from "react";
import { applyUpdate, checkUpdates, observeUpdates, updateDescription, updateIntervalMs, updateLabel, type UpdateState } from "../services/settings/updates";
import { usePreference } from "./usePreferences";

export function useBuildUpdates(protectedChanges: boolean, notify: (message: string) => void) {
  const automatic = usePreference("updates");
  const [state, setState] = useState<UpdateState>({ phase: "idle" });
  const [manual, setManual] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  async function check(manualOnly: boolean) {
    setError("");
    if (manualOnly) setState({ phase: "checking" });
    try { setState(await checkUpdates(manualOnly)); }
    catch {
      if (manualOnly) setState({ phase: "idle" });
      setError("Couldn’t check for updates. Try again or open the release notes.");
    }
  }
  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;
    let stop: (() => void) | undefined;
    void observeUpdates(next => {
      if (!disposed) { setError(""); setState(next); }
    }).then(subscription => {
      if (disposed) { subscription.stop(); return; }
      stop = subscription.stop;
      setManual(subscription.manual);
      if (!automatic) return;
      const poll = async () => {
        await check(subscription.manual);
        if (!disposed) timer = window.setTimeout(poll, updateIntervalMs);
      };
      timer = window.setTimeout(poll, subscription.delay);
    }).catch(() => { if (!disposed) setError("Couldn’t connect to the updater."); });
    return () => { disposed = true; stop?.(); window.clearTimeout(timer); };
  }, [automatic]);

  async function activate() {
    if (state.phase === "failed") return check(false);
    setError("");
    try {
      if (state.phase === "ready" && protectedChanges) throw new Error("Save your work and wait for pending operations to finish.");
      await applyUpdate(state);
    } catch (cause) {
      const message = state.phase === "available" ? "Couldn’t open releases." : String(cause instanceof Error ? cause.message : cause);
      setError(message);
      notify(message);
    }
  }
  const label = updateLabel(state);
  const busy = manual === null || state.phase === "checking" || state.phase === "downloading" || state.phase === "installing";
  return { manual, busy, label, status: error || updateDescription(state), phase: state.phase, activate,
    check: () => { if (manual !== null) void check(manual); } };
}
