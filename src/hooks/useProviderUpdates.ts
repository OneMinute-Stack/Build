import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { SignInProgress } from "../services/providerAccount";

type Updates = Record<string, { version: string; progress: SignInProgress | null; error: string | null }>;

export function useProviderUpdates() {
  const [updates, setUpdates] = useState<Updates>({});
  useEffect(() => {
    if (!isTauri()) return;
    let active = true, received = false;
    const subscription = getCurrentWebview().listen<Updates>("provider-updates", ({ payload }) => {
      received = true;
      if (active) setUpdates(payload);
    });
    // Subscribe first. Opening a new window or closing the release notes can happen mid-transfer.
    void subscription.then(async () => {
      if (!active) return;
      const current = await invoke<Updates>("provider_updates");
      if (active && !received) setUpdates(current);
    }).catch(() => {});
    return () => {
      active = false;
      void subscription.then(stop => stop()).catch(() => {});
    };
  }, []);
  return updates;
}
