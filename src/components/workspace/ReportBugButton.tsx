import { useId, useState } from "react";
import { Bug } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { bugReportUrl, type BugReportContext } from "../../services/bugReport";

export default function ReportBugButton({ context }: { context: BugReportContext }) {
  const tooltip = useId();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState(false);
  async function report() {
    if (opening) return;
    setOpening(true); setError(false);
    try {
      const url = bugReportUrl(context);
      if (isTauri()) await openUrl(url);
      else window.open(url, "_blank", "noopener,noreferrer");
    } catch { setError(true); }
    finally { setOpening(false); }
  }
  return <button type="button" className="report-bug" aria-label="Report a bug" aria-describedby={tooltip} disabled={opening} onClick={() => void report()}>
    <Bug size={19} strokeWidth={1.5} aria-hidden="true" />
    <span id={tooltip} role={error ? "alert" : "tooltip"} className="activity-tooltip" data-error={error || undefined}>
      <span>{error ? "Couldn’t open GitHub." : "Report a bug"}</span>
      <span>{error ? "Click to retry." : "Opens a prefilled GitHub issue"}</span>
    </span>
  </button>;
}
