import { lazy, Suspense } from "react";
import type { ResearchBoard } from "../../services/research";
import { useResearchSplit } from "../../hooks/useResearchSplit";
import "./ResearchWorkspace.css";

const ResearchCanvas = lazy(() => import("./ResearchCanvas"));
const ResearchDocument = lazy(() => import("./ResearchDocument"));

export default function ResearchWorkspace({ board, onChange, onOpenSource }: { board: ResearchBoard; onChange: (fields: Partial<Pick<ResearchBoard, "document" | "canvas" | "view">>) => void; onOpenSource?: (source: { url: string }) => void }) {
  const mode = board.view?.mode ?? "both";
  const { container, split, separator } = useResearchSplit(board.view?.split ?? 50, value => onChange({ view: { mode, split: value } }));
  return <div ref={container} className={`research-workspace research-mode-${mode}`}>
    <div className="research-document-pane" hidden={mode === "canvas"} style={{ width: mode === "both" ? `${split}%` : "100%" }}>
      <Suspense fallback={<p>Opening document…</p>}><ResearchDocument content={board.document} onChange={document => onChange({ document })} /></Suspense>
    </div>
    {mode === "both" && <div className="research-split-divider" role="separator" aria-label="Document and canvas divider" aria-orientation="vertical" aria-valuemin={25} aria-valuemax={75} aria-valuenow={Math.round(split)} tabIndex={0} {...separator} />}
    <div className="research-canvas-pane research-preview-surface" hidden={mode === "document"}>
      <Suspense fallback={<p>Opening canvas…</p>}><ResearchCanvas canvas={board.canvas} name={board.name} onChange={canvas => onChange({ canvas })} onOpenSource={onOpenSource} /></Suspense>
    </div>
  </div>;
}
