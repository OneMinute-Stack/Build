import { useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink } from "lucide-react";
import { releases, releaseUrl } from "../../services/settings/updates";

export default function ReleaseLink({ version }: { version?: string }) {
  const [error, setError] = useState(false);
  const url = version ? releaseUrl(version) : releases;
  return <button type="button" className="pref-action" onClick={() => {
    if (isTauri()) void openUrl(url).catch(() => setError(true));
    else window.open(url, "_blank", "noopener,noreferrer");
  }}>{error ? "Couldn’t open releases" : version ? "Full release notes" : "Release notes"} <ExternalLink aria-hidden="true" /></button>;
}
