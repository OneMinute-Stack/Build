import { useEffect, useSyncExternalStore } from "react";
import { createProviderAccount, type ProviderAccount } from "../services/providerAccount";
import { useAutoDismiss } from "./useAutoDismiss";

export type CodexAccount = ProviderAccount & { name: string | null; avatarUrl?: string | null; plan: string | null };
const signedOut: CodexAccount = { connected: false, pending: false, email: null, name: null, plan: null, error: null };
const signedOutNotice = "Signed out. Your saved Codex credentials have been removed from this app.";

export const codexAccount = createProviderAccount("codex", signedOut, { signOut: "codex_logout", signedOutNotice });
const { refresh, setNotice, login, cancel, signOut: logout } = codexAccount;

export function useCodexAuth() {
  const state = useSyncExternalStore(codexAccount.subscribe, codexAccount.getSnapshot);
  useAutoDismiss(state.notice === signedOutNotice ? state.notice : "", setNotice, 3000);
  useEffect(() => {
    const sync = () => { void refresh().catch(() => {}); };
    sync();
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, []);
  return { ...state, refresh, login, cancel, logout };
}
