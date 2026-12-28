import { Download, RefreshCw } from "lucide-react";
import type { useBuildUpdates } from "../../hooks/useBuildUpdates";

export default function UpdateButton({ updates, settings = false }: { updates: ReturnType<typeof useBuildUpdates>; settings?: boolean }) {
  if (!updates.label) return null;
  const Icon = updates.phase === "ready" || updates.phase === "installing" ? RefreshCw : Download;
  return <button type="button" className={settings ? "pref-action" : "build-update"} disabled={updates.busy}
    title={updates.status} onClick={updates.activate}>
    <Icon size={16} aria-hidden="true" />
    <span>{updates.label}</span>
  </button>;
}
