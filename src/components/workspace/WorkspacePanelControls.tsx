import { PanelLeft, PanelBottom, PanelRight } from "lucide-react";

export default function WorkspacePanelControls({ left, leftPanelId, terminal, right, onLeft, onTerminal, onRight }: {
  left: boolean; leftPanelId: string; terminal: boolean; right: boolean;
  onLeft: () => void; onTerminal: () => void; onRight: () => void;
}) {
  return <div className="workspace-panel-controls" role="group" aria-label="Workspace panels">
    <button type="button" title="Toggle left sidebar" aria-label="Toggle left sidebar" aria-expanded={left} aria-controls={leftPanelId} onClick={onLeft}><PanelLeft size={19} strokeWidth={1.5} /></button>
    <button type="button" title="Toggle terminal (Ctrl+`)" aria-label="Toggle terminal panel" aria-expanded={terminal} onClick={onTerminal}><PanelBottom size={19} strokeWidth={1.5} /></button>
    <button type="button" title="Toggle right sidebar" aria-label="Toggle right sidebar" aria-expanded={right} aria-controls="workspace-right-sidebar" onClick={onRight}><PanelRight size={19} strokeWidth={1.5} /></button>
  </div>;
}
