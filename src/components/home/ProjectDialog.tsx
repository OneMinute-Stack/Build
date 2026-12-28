import { useState } from "react";
import { ArrowRight, X } from "lucide-react";
import { useModalDialog } from "../../hooks/useModalDialog";
import type { ProjectDialogMode } from "../../hooks/useProjectActions";
import HomeIcon from "./HomeIcon";
import { cloneStageLabels, type CloneProgress } from "../../services/projectClone";
import "./ProjectDialog.css";

type ProjectDialogProps = {
  mode: ProjectDialogMode;
  busy: boolean;
  cloneProgress?: CloneProgress | null;
  error: string;
  onClose: () => void;
  onSubmit: (value: string) => Promise<void>;
};

export default function ProjectDialog({ mode, busy, cloneProgress, error, onClose, onSubmit }: ProjectDialogProps) {
  const dialog = useModalDialog();
  const [value, setValue] = useState("");
  const cloning = mode === "clone";
  const stage = cloneProgress?.stage ?? "choosing";
  const percent = cloneProgress?.percent;

  return (
    <dialog ref={dialog} className="project-dialog" aria-labelledby="project-dialog-title" aria-describedby="project-dialog-description"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <form onSubmit={(event) => { event.preventDefault(); if (!busy && value.trim()) void onSubmit(value); }} aria-busy={busy}>
        <div className="project-dialog-body">
        <div className="project-dialog-heading">
          <span className="project-dialog-icon"><HomeIcon icon={cloning ? "branch" : "plus"} /></span>
          <h2 id="project-dialog-title">{cloning ? "Clone a repository" : "Create a project"}</h2>
          <button className="dialog-close" type="button" aria-label="Close dialog" disabled={busy} onClick={onClose}><X aria-hidden="true" /></button>
        </div>
        <p id="project-dialog-description">{cloning ? "Import a Git repository to your device." : "Start with a new, empty project folder."}</p>
        <label htmlFor="project-dialog-input">{cloning ? "Repository URL" : "Project name"}</label>
        <input id="project-dialog-input" autoComplete="off" spellCheck={false} required maxLength={cloning ? 2048 : 100}
          placeholder={cloning ? "https://github.com/owner/repository.git" : "my-project"}
          value={value} disabled={busy} onChange={(event) => setValue(event.target.value)} />
        <p className="project-dialog-hint">{cloning ? "HTTPS and SSH URLs are supported. Choose a destination folder next." : "Choose where to save your project in the next step."}</p>
        {error && <p className="project-dialog-error" role="alert">{error}</p>}
        {busy && <div className="project-dialog-progress" role="status">
          <p>{cloning ? cloneStageLabels[stage] : "Choose a location in the folder picker…"}{cloning && percent != null && <span> · {percent}%</span>}</p>
          {cloning && stage !== "choosing" && <progress aria-label={cloneStageLabels[stage]} max={100} value={percent ?? undefined} />}
        </div>}
        </div>
        <div className="project-dialog-actions">
          <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="dialog-primary" type="submit" disabled={busy || !value.trim()}>{busy ? (cloning ? stage === "choosing" ? "Choose folder…" : stage === "opening" ? "Opening…" : "Cloning…" : "Creating…") : cloning ? "Clone repository" : "Create project"}<ArrowRight aria-hidden="true" /></button>
        </div>
      </form>
    </dialog>
  );
}
