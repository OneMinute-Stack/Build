import { useState } from "react";
import { Eye, FileText, PanelsTopLeft, Plus, X } from "lucide-react";
import type { ResearchBoard } from "../../services/research";
import { useTemplatePreview } from "../../hooks/useTemplatePreview";
import { useModalDialog } from "../../hooks/useModalDialog";
import "./ResearchWorkspace.css";

type PreviewData = ReturnType<typeof useTemplatePreview>;
function TemplateContent({ template, preview, small = false }: { template: ResearchBoard; preview: PreviewData; small?: boolean }) {
  return <div className={`template-preview-content${small ? " is-thumbnail" : ""}`} inert={small || undefined} aria-hidden={small || undefined}>
    {template.document && <div className="template-preview-document research-document"><div className="tiptap" onClick={event => event.preventDefault()} dangerouslySetInnerHTML={{ __html: preview.document }} /></div>}
    {template.canvas && <div className="template-preview-canvas">{preview.image ? <img src={preview.image} alt={small ? "" : `${template.name} canvas`} /> : <span>{preview.error || "Loading canvas…"}</span>}</div>}
  </div>;
}
function PreviewDialog({ template, preview, onClose, onUse }: { template: ResearchBoard; preview: PreviewData; onClose: () => void; onUse: () => void }) {
  const dialog = useModalDialog();
  return <dialog ref={dialog} className="template-preview-dialog" aria-label={`${template.name} preview`} onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <header><h2>{template.name}</h2><button type="button" aria-label="Close preview" onClick={onClose}><X size={18} /></button></header>
    <TemplateContent template={template} preview={preview} />
    <footer><button type="button" onClick={onClose}>Close</button><button type="button" className="template-use-button" onClick={onUse}>Use template</button></footer>
  </dialog>;
}
export default function ResearchTemplateCard({ template, onUse }: { template: ResearchBoard; onUse: (template: ResearchBoard) => void }) {
  const preview = useTemplatePreview(template);
  const [open, setOpen] = useState(false);
  return <article className="research-template-card">
    <div className="research-template-thumbnail"><div className="template-mini-title"><span className="template-window-dots" aria-hidden="true"><i /><i /><i /></span>{template.name}</div><TemplateContent template={template} preview={preview} small /></div>
    <div className="research-template-details">
      <div className="research-template-heading"><h2>{template.name}</h2>
        <div className="research-template-formats">{template.document && <span><FileText size={12} aria-hidden="true" />Document</span>}{template.canvas && <span><PanelsTopLeft size={12} aria-hidden="true" />Canvas</span>}</div>
      </div>
      <p>{template.name.toLowerCase() === "competitor analysis" ? "Understand competitors, customer pain points and market opportunities." : template.id === "template-technology-comparison" ? "Explore desktop architectures, technical trade-offs and adoption considerations." : template.id === "template-market-research" ? "Explore market demand, audience segments, industry trends, and potential opportunities." : "A reusable starting point for your research."}</p>
    </div>
    <footer><button type="button" onClick={() => setOpen(true)} aria-label={`Preview ${template.name}`}><Eye size={16} strokeWidth={1.75} aria-hidden="true" />Preview</button><button type="button" className="template-use-button" onClick={() => onUse(template)} aria-label={`Use ${template.name} template`}><Plus size={16} strokeWidth={1.75} aria-hidden="true" />Use template</button></footer>
    {open && <PreviewDialog template={template} preview={preview} onClose={() => setOpen(false)} onUse={() => { setOpen(false); onUse(template); }} />}
  </article>;
}
