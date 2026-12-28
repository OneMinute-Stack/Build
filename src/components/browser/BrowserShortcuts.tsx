import { useEffect, useRef, useState } from "react";
import { useModalDialog } from "../../hooks/useModalDialog";
import { addBrowserShortcut, browserShortcut, browserShortcutsKey, readBrowserShortcuts, saveBrowserShortcuts, type BrowserShortcut } from "../../services/browserShortcuts";
import BrowserIcon from "./BrowserIcon";
import BrowserSiteIcon from "./BrowserSiteIcon";

function ShortcutDialog({ onClose, onAdd }: { onClose: () => void; onAdd: (site: BrowserShortcut) => string | undefined }) {
  const dialog = useModalDialog();
  const name = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  useEffect(() => { name.current?.focus(); }, []);
  return (
    <dialog ref={dialog} className="unsaved-dialog entry-dialog browser-shortcut-dialog" aria-labelledby="shortcut-title" onCancel={onClose}>
      <form onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const site = browserShortcut(String(data.get("name")), String(data.get("url")));
        if (!site) return setError("Enter a website address such as example.com.");
        const message = onAdd(site);
        if (message) setError(message);
        else onClose();
      }}>
        <h2 id="shortcut-title">Add shortcut</h2>
        <label>Name<input ref={name} name="name" placeholder="Use website name" maxLength={80} autoComplete="off" /></label>
        <label>URL<input name="url" inputMode="url" placeholder="example.com" required maxLength={4096} autoComplete="off" spellCheck={false} /></label>
        {error && <p role="alert">{error}</p>}
        <div className="unsaved-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" type="submit">Add</button>
        </div>
      </form>
    </dialog>
  );
}

export default function BrowserShortcuts({ onOpen }: { onOpen: (url: string) => void }) {
  const [sites, setSites] = useState(readBrowserShortcuts);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (event.key === browserShortcutsKey || event.key === null) setSites(readBrowserShortcuts());
    }
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  return (
    <section className="browser-shortcut-footer" aria-label="Website shortcuts">
      <div className="browser-shortcuts">
        {sites.map(site => (
          <div key={site.url} className="browser-shortcut">
            <button className="browser-tile" title={site.url} onClick={() => onOpen(site.url)}>
              <BrowserSiteIcon url={site.url} />
              <span>{site.name}</span>
            </button>
            <button className="browser-shortcut-remove" aria-label={`Remove shortcut to ${site.name}`} title="Remove shortcut"
              onClick={() => {
                const next = readBrowserShortcuts().filter(item => item.url !== site.url);
                const message = saveBrowserShortcuts(next);
                if (!message) setSites(next);
                setError(message ?? "");
              }}>×</button>
          </div>
        ))}
        <button className="browser-tile browser-add-shortcut" onClick={() => setAdding(true)}>
          <BrowserIcon name="plus" />
          <span>Add shortcut</span>
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {adding && <ShortcutDialog onClose={() => setAdding(false)} onAdd={site => {
        const message = addBrowserShortcut(site);
        if (!message) {
          setSites(readBrowserShortcuts());
          setError("");
        }
        return message;
      }} />}
    </section>
  );
}
