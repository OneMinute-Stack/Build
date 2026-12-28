import { useModalDialog } from "../../hooks/useModalDialog";
import type { FileEntry } from "../../services/workspace";
export default function EntryDialog({ entries, mode, error, busy, onCancel, onSubmit }: { entries: FileEntry[]; mode: "rename" | "delete"; error: string; busy: boolean; onCancel: () => void; onSubmit: (name: string) => void }) {
  const entry = entries[0];
  const ref = useModalDialog();
  const recycle = /Win/.test(navigator.platform) ? "Recycle Bin" : "Trash";
  return <dialog ref={ref} className="unsaved-dialog entry-dialog" aria-labelledby="entry-dialog-title" onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}>
    <form onSubmit={event => { event.preventDefault(); onSubmit(String(new FormData(event.currentTarget).get("name") ?? "")); }}>
      <h2 id="entry-dialog-title">{mode === "rename" ? "Rename" : `Move to ${recycle}?`}</h2>
      {mode === "rename" ? (
        <input name="name" defaultValue={entry.name} aria-label="New name" disabled={busy} onFocus={event => event.currentTarget.select()} />
      ) : entries.length > 1 ? <>
        <p>{entries.length} items will be moved to {recycle}. {entries.some(item => item.directory) && "Selected folders include all their contents."}</p>
        <ul className="entry-delete-list">{entries.map(item => <li key={item.path}>{item.path}</li>)}</ul>
      </> : <p>“{entry.name}”{entry.directory ? " and its contents" : ""} will be moved to {recycle}. You can restore it from there.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="unsaved-actions"><button className="entry-cancel" type="button" disabled={busy} onClick={onCancel}>Cancel</button><button className="primary" type="submit" disabled={busy}>{busy ? "Working…" : mode === "rename" ? "Rename" : `Move to ${recycle}`}</button></div>
    </form>
  </dialog>;
}
