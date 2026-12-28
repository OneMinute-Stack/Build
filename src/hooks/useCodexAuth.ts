import { useSyncExternalStore } from "react";
import { codexSignedOutNotice, providerAccounts } from "../services/providerAccounts";
import { useAutoDismiss } from "./useAutoDismiss";

export type { CodexAccount } from "../services/providerAccounts";
const { subscribe, getSnapshot, refresh, setNotice, login, cancel, signOut: logout } = providerAccounts.codex;

export function useCodexAuth() {
  const state = useSyncExternalStore(subscribe, getSnapshot);
  useAutoDismiss(state.notice === codexSignedOutNotice ? state.notice : "", setNotice, 3000);
  return { ...state, refresh, login, cancel, logout };
}
