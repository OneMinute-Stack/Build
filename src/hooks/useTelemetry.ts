import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export function useTelemetryPreference() {
  const [enabled, setEnabled] = useState(false);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let revision = 0;
    const unlisten = listen<boolean>("telemetry-changed", event => {
      revision++;
      if (!cancelled) setEnabled(event.payload);
    });
    void unlisten.then(async () => {
      const version = revision;
      const value = await invoke<boolean>("telemetry_settings");
      if (!cancelled) {
        if (version === revision) setEnabled(value);
        setReady(true);
      }
    }).catch(() => { if (!cancelled) setError("Usage analytics unavailable"); });
    return () => { cancelled = true; void unlisten.then(stop => stop()).catch(() => {}); };
  }, []);
  async function change(value: boolean) {
    setSaving(true); setError("");
    try { setEnabled(await invoke<boolean>("telemetry_settings", { enabled: value })); }
    catch { setError("Couldn’t save usage analytics preference"); }
    finally { setSaving(false); }
  }
  return { enabled, ready, saving, error, change };
}

export function useTelemetry() {
  const { enabled } = useTelemetryPreference();
  useEffect(() => {
    if (!enabled || !isTauri()) return;
    let lastActivity = Date.now();
    let lastTick = Date.now();
    let pending = false;
    // Only an activity boolean crosses IPC. Keys, targets, positions and text are never read.
    const activity = (event: Event) => {
      if (event.isTrusted) lastActivity = Date.now();
    };
    const pulse = () => {
      const now = Date.now();
      if (now < lastTick || now - lastTick > 10_000) lastActivity = 0;
      lastTick = now;
      const active = document.visibilityState === "visible" && document.hasFocus()
        && now >= lastActivity && now - lastActivity < 60_000;
      if (pending) return;
      pending = true;
      void invoke("telemetry_pulse", { active }).catch(() => {}).finally(() => { pending = false; });
    };
    const focus = (event: Event) => { activity(event); pulse(); };
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"];
    for (const name of events) window.addEventListener(name, activity, { capture: true, passive: true });
    window.addEventListener("focus", focus);
    window.addEventListener("blur", pulse);
    document.addEventListener("visibilitychange", pulse);
    pulse();
    const timer = window.setInterval(pulse, 5000);
    return () => {
      window.clearInterval(timer);
      for (const name of events) window.removeEventListener(name, activity, true);
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", pulse);
      document.removeEventListener("visibilitychange", pulse);
      void invoke("telemetry_pulse", { active: false }).catch(() => {});
    };
  }, [enabled]);
}
