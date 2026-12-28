import { useSyncExternalStore } from "react";
import type { Provider } from "../services/chat/native";
import type { ProviderAccount } from "../services/providerAccount";
import { downloadDetails } from "../services/virtualDevice";
import { claudeAccount } from "./useClaudeAuth";
import { codexAccount } from "./useCodexAuth";

const names = { codex: "Codex", claude: "Claude Code" };
const accounts = { codex: codexAccount, claude: claudeAccount };

/** What a sign-in is doing right now, in words. */
export function useProviderSignIn(provider: Provider) {
  const { subscribe, getSnapshot, getProgress, login, cancel } = accounts[provider];
  const { account } = useSyncExternalStore<{ account: ProviderAccount }>(subscribe, getSnapshot);
  const progress = useSyncExternalStore(subscribe, getProgress);
  const name = names[provider], step = progress?.step ?? "preparing";
  const download = step === "downloading" && progress?.total
    ? downloadDetails({ bytes: progress.received, total: progress.total, bytesPerSecond: progress.speed }) : undefined;
  const text = {
    preparing: { title: `Getting ${name} ready…`, hint: "Checking whether it’s already on this computer.", short: "Connecting…" },
    downloading: {
      title: `Downloading ${name}`, short: download?.percent === undefined ? "Downloading…" : `Downloading ${download.percent}%`,
      hint: progress?.waiting ? "The connection isn’t responding. Build keeps trying." : "This is only needed once. You can keep working in Build.",
    },
    installing: {
      title: `Installing ${name}…`, short: "Installing…",
      hint: progress?.waiting ? "Another program is still checking the new files, usually antivirus software. Build continues as soon as it’s done." : "This can take a minute.",
    },
    browser: { title: `Finish signing in to ${name} in your browser`, hint: "Then return to Build.", short: "Waiting for sign-in…" },
    verifying: { title: "Checking your sign-in…", hint: "", short: "Checking…" },
    cancelling: { title: "Cancelling…", hint: "", short: "Cancelling…" },
  }[step];
  return { ...text, step, download, link: progress?.link ?? undefined, pending: account.pending, error: account.error, login, cancel };
}
