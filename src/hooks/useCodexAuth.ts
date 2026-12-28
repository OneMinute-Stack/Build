import { useEffect, useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { clearModelCache } from "../services/chat/models";
import { useAutoDismiss } from "./useAutoDismiss";

export type CodexAccount = {
  connected: boolean;
  pending: boolean;
  email: string | null;
  name: string | null;
  avatarUrl?: string | null;
  plan: string | null;
  error: string | null;
};
const signedOut: CodexAccount = {
  connected: false, pending: false, email: null, name: null, plan: null, error: null,
};
const signedOutNotice = "Signed out. Your saved Codex credentials have been removed from this app.";

// Profile and chat composers share one native login operation and account state.
let snapshot = { account: signedOut, notice: "", busy: false, restoring: isTauri() };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const getSnapshot = () => snapshot;
let statusRequest: Promise<CodexAccount> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let operation = 0;
function update(next: Partial<typeof snapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}
const setNotice = (notice: string) => update({ notice });
function received(account: CodexAccount, notice?: string) {
  const changed = JSON.stringify(account) !== JSON.stringify(snapshot.account);
  update({ account, restoring: false, notice: notice ?? account.error
    ?? (account.pending ? "Finish signing in with ChatGPT in your browser."
      : snapshot.notice === signedOutNotice ? signedOutNotice : "") });
  if (changed) {
    clearModelCache();
    window.dispatchEvent(new Event("build-agent-auth-changed"));
  }
  clearTimeout(timer);
  if (account.pending) timer = setTimeout(() => void refresh().catch(() => {}), 1500);
}
async function refresh() {
  if (!isTauri()) return signedOut;
  if (snapshot.busy) return snapshot.account;
  const version = operation;
  if (!statusRequest) {
    const request = invoke<CodexAccount>("codex_auth_status").finally(() => {
      if (statusRequest === request) statusRequest = undefined;
    });
    statusRequest = request;
  }
  try {
    const account = await statusRequest;
    if (version === operation && !snapshot.busy) received(account);
    return account;
  } catch (error) {
    if (version === operation) update({ restoring: false, notice: String(error) });
    throw error;
  }
}
async function codexAction(action: "login" | "cancel_login" | "logout") {
  if (!isTauri()) {
    setNotice("Open the OneMinute Build desktop app to sign in securely with ChatGPT.");
    return;
  }
  if (snapshot.busy || snapshot.restoring) return;
  operation++;
  statusRequest = undefined;
  clearTimeout(timer);
  update({ busy: true, notice: action === "login" ? "Preparing Codex and installing it if needed…" : "" });
  try {
    if (action === "login") received(await invoke<CodexAccount>("codex_login"));
    else {
      await invoke(`codex_${action}`);
      received(signedOut, action === "logout" ? signedOutNotice : "Sign-in cancelled.");
    }
  } catch (error) { setNotice(String(error)); }
  finally { update({ busy: false, restoring: false }); }
}

export function useCodexAuth() {
  const state = useSyncExternalStore(subscribe, getSnapshot);
  useAutoDismiss(state.notice === signedOutNotice ? state.notice : "", setNotice, 3000);
  useEffect(() => {
    const sync = () => { void refresh().catch(() => {}); };
    sync();
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, []);
  return { ...state, setNotice, codexAction, refresh };
}
