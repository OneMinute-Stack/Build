import { useEffect, useRef, useState } from "react";
import { ChevronDown, CircleCheck, CircleStop, Download, Files, Globe, MessagesSquare, RefreshCw, X } from "lucide-react";
import bolt from "../../assets/brand-bolt.svg";
import { useModalDialog } from "../../hooks/useModalDialog";
import { useLightTheme } from "../../hooks/useWorkspaceAppearance";
import { buildVersion } from "../../services/settings/updates";
import notes from "../../services/settings/releaseNotes.json";
import ProviderUpdates from "../providers/ProviderUpdates";
import ReleaseLink from "./ReleaseLink";
import "./ReleaseNotesDialog.css";

const icons: Record<string, typeof Download> = { download: Download, restart: RefreshCw, files: Files, browser: Globe, chat: MessagesSquare, stop: CircleStop };
const matchesVersion = notes.version === buildVersion;

export default function ReleaseNotesDialog({ onClose }: { onClose: () => void }) {
  const dialog = useModalDialog();
  const light = useLightTheme();
  const [expanded, setExpanded] = useState(false);
  const details = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (expanded) details.current?.scrollIntoView({ block: "nearest" });
  }, [expanded]);

  return (
    <dialog ref={dialog} className="release-notes" data-theme={light ? "light" : "dark"}
      aria-labelledby="release-title" onCancel={event => { event.preventDefault(); onClose(); }}>
      <header>
        <img src={bolt} alt="" width="15" height="21" /><strong>OneMinute Build</strong>
        <button type="button" aria-label="Close release notes" onClick={onClose}><X /></button>
      </header>
      <div className="release-body">
        <div className="release-success"><CircleCheck aria-hidden="true" />Update installed</div>
        <h2 id="release-title">What’s new in Build {buildVersion}</h2>
        <ProviderUpdates inline />
        {matchesVersion ? <>
          <div className="release-highlights">
            {notes.highlights.map(({ icon, title, description }) => {
              const Icon = icons[icon] ?? CircleCheck;
              return <div key={title}>
                <Icon aria-hidden="true" />
                <div><h3>{title}</h3><p>{description}</p></div>
              </div>;
            })}
          </div>
          <div ref={details} id="release-details" hidden={!expanded}>
            {notes.details.map(({ title, description }) => (
              <div key={title}><h3>{title}</h3><p>{description}</p></div>
            ))}
          </div>
        </> : <p>See the full release notes on GitHub for changes in this version.</p>}
      </div>
      <footer>
        {matchesVersion ? <button type="button" aria-expanded={expanded} aria-controls="release-details"
          onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show less" : "Full release notes"}<ChevronDown aria-hidden="true" />
        </button> : <ReleaseLink version={buildVersion} />}
        <button type="button" className="release-done" onClick={onClose}>Got it</button>
      </footer>
    </dialog>
  );
}
