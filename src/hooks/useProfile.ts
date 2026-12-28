import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { useCodexAuth } from "./useCodexAuth";
import type { Provider } from "../services/chat/native";
import { useClaudeAuth } from "./useClaudeAuth";
import { clearModelCache } from "../services/chat/models";
import { createUsageCache } from "../services/profileCache";
import type { Limits, RecordRow } from "../services/profile";
import { claudePlanCache, claudeUsageKey, readClaudePlanUsage } from "../services/claudePlanUsage";

export type ProfileAuth = ReturnType<typeof useCodexAuth>;
const plans = createUsageCache<Limits | null>(limits => Math.min(
  (limits?.primary?.resetsAt ?? Infinity) * 1000,
  (limits?.secondary?.resetsAt ?? Infinity) * 1000,
));
function accountKey(account: ProfileAuth["account"]) {
  return account.connected ? JSON.stringify([account.email, account.name, account.plan]) : "signed-out";
}

export function useOpenConversations(visible: boolean) {
  const [counts, setCounts] = useState<Partial<Record<Provider, number>>>({});
  useEffect(() => {
    if (!visible) return;
    let active = true;
    let version = 0;
    async function read() {
      const current = ++version;
      const result = await invoke<Record<Provider, number>>("profile_sessions").catch(() => ({}));
      if (active && current === version) setCounts(result);
    }
    const subscription = listen("profile-sessions-changed", read).catch(() => undefined);
    void subscription.then(() => { if (active) void read(); });
    return () => {
      active = false;
      void subscription.then(stop => stop?.());
    };
  }, [visible]);
  return counts;
}

export function useProfile(auth: ProfileAuth) {
  const claudeAuth = useClaudeAuth();
  const key = accountKey(auth.account);
  const claudeKey = claudeUsageKey(claudeAuth.account);
  const [now, setNow] = useState(Date.now);
  const [loading, setLoading] = useState(() => !plans.fresh(key));
  const [error, setError] = useState("");
  const request = useRef(0);
  const refresh = useCallback(async (only?: Provider, { force = true } = {}) => {
    const id = ++request.current;
    setLoading(force || !plans.fresh(key) || (claudeAuth.account.connected && !claudePlanCache.fresh(claudeKey)));
    setError("");
    const loadCodex = () => plans.read(key, async () => {
      const account = await auth.refresh();
      if (!account.connected || accountKey(account) !== key) return null;
      return invoke<Limits>("codex_plan_limits");
    }, force);
    const loadClaude = async () => {
      const account = await claudeAuth.refresh();
      if (!account.connected || claudeUsageKey(account) !== claudeKey) return;
      return readClaudePlanUsage(account, force);
    };
    const result = await Promise.allSettled([
      only !== "claude" && loadCodex(), only !== "codex" && loadClaude(),
    ]);
    if (id !== request.current) return;
    if (result.some(entry => entry.status === "rejected")) setError("Some account details couldn’t be refreshed.");
    setNow(Date.now());
    setLoading(false);
  }, [auth.refresh, claudeAuth.refresh, key, claudeKey]);
  useEffect(() => {
    void refresh(undefined, { force: false });
    return () => { request.current++; };
  }, [refresh]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  async function change(provider: Provider, enabled: boolean) {
    setError("");
    clearModelCache();
    if (provider === "codex") {
      await auth.codexAction(enabled ? "login" : "logout");
      return;
    }
    setLoading(true);
    try {
      if (enabled) await claudeAuth.login(); else await claudeAuth.disconnect();
      setLoading(false);
    } catch {
      setError("Couldn’t update the Claude connection.");
      setLoading(false);
    }
  }
  const plan = plans.peek(key);
  const claudeUsage = claudePlanCache.peek(claudeKey)?.data;
  const times = { codex: plan?.at, claude: claudeUsage?.checkedAt };
  return { now, limits: plan?.data, claudeUsage, times, claude: claudeAuth.account.connected, claudeAuth, loading, error, refresh, change };
}

type UsageReport = { rows: RecordRow[]; partial: boolean };

export function useProjectTokens(workspace: string, codex: boolean, claude: boolean) {
  const [report, setReport] = useState<UsageReport>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setReport(undefined);
    setError(false);
    if (!codex && !claude) return;
    async function sync() {
      if (!active) return;
      try {
        if (!document.hidden) {
          const result = await invoke<UsageReport>("project_tokens", { workspace, codex, claude });
          if (active) {
            setReport(result);
            setError(false);
          }
        }
      } catch {
        if (active) {
          setReport(undefined);
          setError(true);
        }
      } finally {
        if (active) timer = setTimeout(sync, 30_000);
      }
    }
    // Defer the first read until after mount, including StrictMode replay.
    timer = setTimeout(sync, 0);
    return () => { active = false; clearTimeout(timer); };
  }, [workspace, codex, claude]);
  return { rows: report?.rows, partial: report?.partial, error };
}
