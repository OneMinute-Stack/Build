import { useModalDialog } from "../../hooks/useModalDialog";
export default function UnsavedDialog({ paths, working, onChoose }: { paths: string[]; working: boolean; onChoose: (choice: "save" | "discard" | "cancel") => void }) {
  const ref = useModalDialog();
  return <dialog ref={ref} className="unsaved-dialog" aria-labelledby="unsaved-title" onCancel={event => { event.preventDefault(); if (!working) onChoose("cancel"); }}>
    <h2 id="unsaved-title">Save your changes?</h2>
    <p>{paths.length === 1 ? paths[0] : `${paths.length} files`} {paths.length === 1 ? "has" : "have"} unsaved changes.</p>
    <div className="unsaved-actions">
      <button disabled={working} onClick={() => onChoose("cancel")}>Cancel</button>
      <button disabled={working} onClick={() => onChoose("discard")}>Don’t save</button>
      <button className="primary" disabled={working} onClick={() => onChoose("save")}>{working ? "Saving…" : "Save"}</button>
    </div>
  </dialog>;
}
