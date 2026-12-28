import { invoke } from "@tauri-apps/api/core";
import type { Provider } from "./native";

// Each mounted chat pool can retain several idle conversations. Publish only
// confirmed identities, never drafts, history entries or pending resumes.
const open = new Map<symbol, [Provider, string]>();
let pending = Promise.resolve();

export function trackConversation(owner: symbol, provider: Provider, id: string | null) {
  if (id) {
    if (open.get(owner)?.[1] === id) return;
    open.set(owner, [provider, id]);
  } else if (!open.delete(owner)) return;

  pending = pending.then(async () => {
    await invoke("profile_sessions", { open: [...open.values()] });
  }).catch(error => console.warn("Could not update open conversations", error));
}
