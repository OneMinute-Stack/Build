import { useRef, useState, type MouseEvent } from "react";
import { Hash, Plus, MoreHorizontal } from "lucide-react";
import { useModalDialog } from "../../hooks/useModalDialog";
import type { useDesignDocuments } from "../../hooks/useDesignDocuments";
import DesignDocumentMenu from "./DesignDocumentMenu";
import "./Designs.css";
type Dialog = { mode: "Create" | "Rename" | "Delete"; id?: string; name: string };
function DesignDialog({ dialog, busy, onCancel, onSubmit }: { dialog: Dialog; busy: boolean; onCancel: () => void; onSubmit: (name: string) => void }) {
  const ref = useModalDialog();
  return <dialog ref={ref} className="unsaved-dialog entry-dialog" onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}><form onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); onSubmit(String(data.get("name") ?? "")); }}>
    <h2>{dialog.mode} design{dialog.mode === "Delete" ? "?" : ""}</h2>
    {dialog.mode === "Delete" ? <p>Delete “{dialog.name}” and its contents? This cannot be undone.</p> : <input aria-label="Design name" name="name" defaultValue={dialog.name} required maxLength={120} />}
    <div className="unsaved-actions"><button type="button" disabled={busy} onClick={onCancel}>Cancel</button><button className={dialog.mode === "Delete" ? "design-delete" : "primary"} disabled={busy}>{dialog.mode}</button></div>
  </form></dialog>;
}
export default function DesignPanel({ designs }: { designs: ReturnType<typeof useDesignDocuments> }) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [menu, setMenu] = useState<{ id: string; name: string; x: number; y: number; source: "header" | "row" } | null>(null);
  const menuAnchor = useRef<HTMLButtonElement | null>(null);
  const activeDocument = designs.documents.find(document => document.id === designs.active);
  const create = () => { setMenu(null); setDialog({ mode: "Create", name: "Untitled design" }); };
  const openMenu = (event: MouseEvent<HTMLButtonElement>, document: { id: string; name: string }, source: "header" | "row" = "row") => {
    const button = event.currentTarget, bounds = button.getBoundingClientRect();
    const sameAnchor = menuAnchor.current === button;
    menuAnchor.current = button;
    setMenu(current => current?.id === document.id && sameAnchor ? null : { id: document.id, name: document.name, x: bounds.left, y: bounds.bottom, source });
  };
  return <div className="design-panel"><header><h2 title="Design & Prototype">Design &amp; Prototype</h2><div className="design-header-actions"><button aria-label="New design" title="New design" disabled={!designs.ready || designs.busy} onClick={create}><Plus aria-hidden="true" /></button><button aria-label="Current design actions" title="Current design actions" aria-haspopup="menu" aria-expanded={menu?.source === "header"} disabled={!activeDocument || designs.busy} onClick={event => { if (activeDocument) openMenu(event, activeDocument, "header"); }}><MoreHorizontal aria-hidden="true" /></button></div></header>
    <div>
      <nav aria-label="Design documents">{designs.documents.map(document => <div className="design-document-row" key={document.id}><button aria-current={designs.active === document.id ? "page" : undefined} title={document.name} onClick={() => { setMenu(null); designs.open(document.id); }}><Hash aria-hidden="true" /><span>{document.name}</span></button><button className="design-document-actions" aria-label={`Actions for ${document.name}`} title={`Actions for ${document.name}`} aria-haspopup="menu" aria-expanded={menu?.id === document.id && menu?.source === "row"} disabled={designs.busy} onClick={event => openMenu(event, document)}><MoreHorizontal aria-hidden="true" /></button></div>)}</nav>
      {!designs.ready && <p className="design-muted">Opening designs…</p>}
    </div>
    {menu && <DesignDocumentMenu canDelete={designs.documents.length > 1} {...menu} anchor={menuAnchor} busy={designs.busy} onClose={() => setMenu(null)} onAction={mode => { setDialog({ mode, id: menu.id, name: menu.name }); setMenu(null); }} />}
    {dialog && <DesignDialog dialog={dialog} busy={designs.busy} onCancel={() => setDialog(null)} onSubmit={async name => {
      const done = dialog.mode === "Create" ? designs.create(name, "web") : dialog.mode === "Rename" ? designs.apply(dialog.id!, { type: "rename", name }) : await designs.remove(dialog.id!);
      if (done) setDialog(null);
    }} />}
  </div>;
}
