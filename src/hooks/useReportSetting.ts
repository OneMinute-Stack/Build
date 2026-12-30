import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** A choice about reports. The native app keeps it, and every window shows the same value. */
function useReportSetting<T>(name: "telemetry" | "diagnostics", label: string, initial: T) {
  const [value, setValue] = useState(initial);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (import.meta.env.DEV || !isTauri()) return;
    let cancelled = false;
    let revision = 0;
    const unlisten = listen<T>(`${name}-changed`, event => {
      revision++;
      if (!cancelled) setValue(event.payload);
    });
    void unlisten.then(async () => {
      const version = revision;
      const value = await invoke<T>(`${name}_settings`);
      if (!cancelled) {
        if (version === revision) setValue(value);
        setReady(true);
      }
    }).catch(() => { if (!cancelled) setError(`${label} unavailable`); });
    return () => { cancelled = true; void unlisten.then(stop => stop()).catch(() => {}); };
  }, [name, label]);
  async function change(enabled: boolean) {
    setSaving(true); setError("");
    try { setValue(await invoke<T>(`${name}_settings`, { enabled })); }
    catch { setError(`Couldn’t save ${label.toLowerCase()} preference`); }
    finally { setSaving(false); }
  }
  return { value, ready, saving, error, change };
}

export const useTelemetryPreference = () => useReportSetting("telemetry", "Usage analytics", false);

export type CrashReports = ReturnType<typeof useCrashReports>;
/** Nothing is sent until the user has seen this setting once. */
export function useCrashReports() {
  const setting = useReportSetting("diagnostics", "Crash reports", { enabled: false, noticed: true });
  const [closed, setClosed] = useState(false);
  return {
    ...setting,
    unseen: setting.ready && !setting.value.noticed && !closed,
    /** The setting was on screen and stays as it is. */
    accept: () => {
      if (!setting.ready || setting.value.noticed) return;
      setClosed(true);
      void setting.change(setting.value.enabled);
    },
    close: () => setClosed(true),
  };
}
