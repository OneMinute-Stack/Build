import { useModalDialog } from "../../hooks/useModalDialog";
import { useLightTheme } from "../../hooks/useWorkspaceAppearance";
import type { CrashReports } from "../../hooks/useReportSetting";
import "./ReleaseNotesDialog.css";

/** Shown once to people who set up Build before it could send crash reports. */
export default function CrashReportsNotice({ reports }: { reports: CrashReports }) {
  const dialog = useModalDialog();
  const light = useLightTheme();
  return (
    // Escape is not an answer, so the question comes back at the next start.
    <dialog ref={dialog} className="release-notes" data-theme={light ? "light" : "dark"}
      aria-labelledby="reports-title" onCancel={event => { event.preventDefault(); reports.close(); }}>
      <div className="release-body">
        <h2 id="reports-title">Help fix crashes in Build</h2>
        <p>Build can now report crashes, errors in its interface, and failed starts and updates. A report has the type of error, its position in Build’s code, the Build version, your system and a random ID.</p>
        <p>It never has your chats, code, file names or account details. No report has been sent yet. You can change this at any time in Settings under Privacy &amp; Data.</p>
        {reports.error && <p role="status">{reports.error}</p>}
      </div>
      <footer>
        <button type="button" disabled={reports.saving} onClick={() => void reports.change(false)}>Don’t send</button>
        <button type="button" className="release-done reports-send" disabled={reports.saving} onClick={() => void reports.change(true)}>Send reports</button>
      </footer>
    </dialog>
  );
}
