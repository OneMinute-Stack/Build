import { useState } from "react";
import { X } from "lucide-react";
import { useProviderUpdates } from "../../hooks/useProviderUpdates";
import { useLightTheme } from "../../hooks/useWorkspaceAppearance";
import { downloadDetails } from "../../services/virtualDevice";
import "./SignInStatus.css";
import "./ProviderUpdates.css";

export default function ProviderUpdates({ inline = false }: { inline?: boolean }) {
  const updates = useProviderUpdates();
  const light = useLightTheme();
  const [dismissed, setDismissed] = useState<string[]>([]);
  const rows = Object.entries(updates).filter(([name]) => !dismissed.includes(name));
  if (!rows.length) return null;
  return <aside aria-label="Agent updates" className="provider-updates" data-inline={inline} data-theme={light ? "light" : "dark"}>
    {rows.map(([name, { version, progress, error }]) => {
      const installing = progress?.step === "installing";
      const download = progress?.step === "downloading"
        ? downloadDetails({ bytes: progress.received, total: progress.total, bytesPerSecond: progress.speed }) : undefined;
      const percent = !progress || installing ? 100 : download?.percent ?? (progress.received ? undefined : 0);
      const title = error ? "Couldn’t update" : !progress ? "Updated" : installing ? "Installing" : "Downloading";
      return <div key={name} className="sign-in-status">
        <div className="sign-in-details">
          <strong role="status">{title} {name} {version}</strong>
          {error ? <button type="button" aria-label={`Dismiss ${name} update error`} onClick={() => setDismissed(items => [...items, name])}><X size={14} /></button>
            : percent !== undefined && <span>{percent}%</span>}
        </div>
        {error ? <p>{error} Build will try again next time it opens.</p> : <>
          <progress aria-label={`${name} download`} max={100} value={percent} />
          {download && <div className="sign-in-details"><span>{download.size}</span>
            <span>{[download.speed, download.eta].filter(Boolean).join(" · ")}</span></div>}
          {progress?.waiting && <p>{installing ? "Waiting for the new files to become available…" : "Waiting for the connection to resume…"}</p>}
        </>}
      </div>;
    })}
  </aside>;
}
