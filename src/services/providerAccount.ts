import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Provider } from "./chat/native";

export type SignInProgress = {
  step: "preparing" | "downloading" | "installing" | "browser" | "verifying" | "cancelling";
  received: number; total: number; speed: number; waiting: boolean;
  /** The sign-in page, for when the browser did not open. */
  link: string | null;
};
export type ProviderAccount = { connected: boolean; pending: boolean; email: string | null; error: string | null };
type Status<T> = T & { progress: SignInProgress | null; checkedAt: number | null };

/**
 * The native side owns every sign-in, and what is known about the account. This is one
 * shared view of it for all pages of a window. Nothing else asks for the status.
 */
export function createProviderAccount<T extends ProviderAccount>(provider: Provider, signedOut: T, options: {
  signOut: string; signedOutNotice?: string; notice?: (account: T) => string; changed?: (next: T, previous: T) => void;
}) {
  let snapshot = { account: signedOut, notice: "", busy: false, restoring: isTauri(), checkedAt: undefined as number | undefined };
  // Kept apart, so a download only redraws what shows its progress.
  let progress: SignInProgress | null = null;
  const listeners = new Set<() => void>();
  let request: Promise<Status<T>> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let operation = 0;
  let watching = false;

  function update(next: Partial<typeof snapshot>) {
    if (Object.entries(next).some(([key, value]) => snapshot[key as keyof typeof snapshot] !== value)) snapshot = { ...snapshot, ...next };
    for (const listener of listeners) listener();
  }
  function received({ progress: step, checkedAt, ...status }: Status<T>, notice?: string) {
    const previous = snapshot.account;
    // Signing in again keeps a connection that already works, such as API billing.
    const account = status.pending && previous.connected ? { ...previous, pending: true, error: null } : status as unknown as T;
    const identity = (value: T) => JSON.stringify({ ...value, pending: false, error: null });
    const changed = identity(account) !== identity(previous);
    if (changed) options.changed?.(account, previous);
    progress = step;
    update({
      account: JSON.stringify(account) === JSON.stringify(previous) ? previous : account,
      checkedAt: account.pending ? snapshot.checkedAt : checkedAt ?? Date.now(), restoring: false,
      notice: notice ?? (!account.connected && !account.pending && !account.error && snapshot.notice === options.signedOutNotice
        ? snapshot.notice : options.notice?.(account) ?? ""),
    });
    if (changed) window.dispatchEvent(new Event("build-agent-auth-changed"));
    clearTimeout(timer);
    if (account.pending) timer = setTimeout(() => void refresh().catch(() => {}), step?.step === "browser" ? 1000 : 400);
  }
  function failed(error: unknown) {
    progress = null;
    // A sign-in always answers, so a failed request means that none is running.
    update({ account: snapshot.account.pending ? { ...snapshot.account, pending: false } : snapshot.account, restoring: false, notice: String(error) });
  }
  /** Asks the native side, which only starts the provider if its answer is old or `again` is set. */
  async function refresh(again = false): Promise<T> {
    if (!isTauri() || snapshot.busy) return snapshot.account;
    const version = operation;
    if (!request || again) {
      const current = invoke<Status<T>>(`${provider}_auth_status`, { again }).finally(() => { if (request === current) request = undefined; });
      request = current;
    }
    try {
      const account = await request;
      if (version === operation) received(account);
      return account;
    } catch (error) {
      if (version === operation) failed(error);
      throw error;
    }
  }
  async function run(action: "login" | "cancel" | "signOut") {
    if (!isTauri()) { update({ notice: "Open the OneMinute Build desktop app to connect your agents." }); return; }
    if (snapshot.busy) return;
    operation++;
    request = undefined;
    clearTimeout(timer);
    if (action === "cancel") progress = { step: "cancelling", received: 0, total: 0, speed: 0, waiting: false, link: null };
    update({ busy: true, notice: "" });
    try {
      if (action === "login") received(await invoke<Status<T>>(`${provider}_login`));
      else {
        await invoke(action === "cancel" ? `${provider}_cancel_login` : options.signOut);
        // Cancelling a sign-in does not end a connection that already worked.
        if (action === "cancel") received({ ...(snapshot.account.connected ? snapshot.account : signedOut), pending: false, error: null, progress: null, checkedAt: snapshot.checkedAt ?? null });
        else received({ ...signedOut, progress: null, checkedAt: null }, options.signedOutNotice);
      }
    } catch (error) { failed(error); }
    finally { update({ busy: false, restoring: false }); }
    if (action !== "login") void refresh().catch(() => {});
  }
  function watch() {
    if (watching || !isTauri()) return;
    watching = true;
    const sync = () => { void refresh().catch(() => {}); };
    window.addEventListener("focus", sync);
    // Another window signed in or out, or found out that the account is gone.
    void listen<Provider>("provider-account-changed", ({ payload }) => { if (payload === provider) sync(); }).catch(() => {});
    sync();
  }
  return {
    subscribe: (listener: () => void) => { listeners.add(listener); watch(); return () => { listeners.delete(listener); }; },
    getSnapshot: () => snapshot,
    getProgress: () => progress,
    setNotice: (notice: string) => update({ notice }),
    refresh,
    login: () => run("login"), cancel: () => run("cancel"), signOut: () => run("signOut"),
  };
}
