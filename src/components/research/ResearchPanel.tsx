import ResearchIcon from "./ResearchIcon";
import ResearchBoardsHelp from "./ResearchBoardsHelp";
import { useState } from "react";
import type { useResearchBoards } from "../../hooks/useResearchBoards";
import { useResearchBoardReorder } from "../../hooks/useResearchBoardReorder";
import { useModalDialog } from "../../hooks/useModalDialog";
function BoardDialog({ name, mode, onCancel, onSubmit }: { name: string; mode: string; onCancel: () => void; onSubmit: (name: string) => void }) {
  const ref = useModalDialog();
  return <dialog ref={ref} className="unsaved-dialog entry-dialog" onCancel={onCancel}><form onSubmit={e => { e.preventDefault(); const value = String(new FormData(e.currentTarget).get("name") ?? "").trim(); if (mode === "Delete" || value) onSubmit(value); }}><h2>{mode} board{mode === "Delete" ? "?" : ""}</h2>{mode === "Delete" ? <p>Delete “{name}” and its contents, including all Research AI conversations and their Codex sessions? This cannot be undone.</p> : <input name="name" aria-label="Board name" defaultValue={name} maxLength={120} required />}<div className="unsaved-actions"><button type="button" onClick={onCancel}>Cancel</button><button className="primary" type="submit">{mode}</button></div></form></dialog>;
}
export default function ResearchPanel({ research }: { research: ReturnType<typeof useResearchBoards> }) {
  const [dialog, setDialog] = useState<{ mode: string; id?: string; name: string } | null>(null);
  const boards = research.visibleBoards;
  const drag = useResearchBoardReorder(boards.map(board => board.id), research.reorder);
  return <div className="research-panel"><header><div className="research-panel-heading"><h2>Research Boards</h2><ResearchBoardsHelp /></div><div className="research-header-actions"><button title="New board" aria-label="New board" disabled={!research.ready} onClick={() => setDialog({ mode: "Create", name: "Untitled board" })}><ResearchIcon name="plus" /></button><details className="research-menu"><summary aria-label="Board actions" title="Board actions"><ResearchIcon name="more" /></summary><div><button disabled={!research.current} onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); if (research.current) setDialog({ mode: "Rename", id: research.current.id, name: research.current.name }); }}>Rename board</button><button disabled={!research.current} onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); if (research.current) setDialog({ mode: "Delete", id: research.current.id, name: research.current.name }); }}>Delete board</button></div></details></div></header>
    <div className="research-board-list" onPointerDown={drag.onPointerDown} onPointerMove={drag.onPointerMove} onPointerUp={drag.onPointerUp} onPointerCancel={drag.onPointerCancel} onLostPointerCapture={drag.onPointerCancel} onClickCapture={drag.onClickCapture} onKeyDown={drag.onKeyDown}>
      {boards.map(board => <div key={board.id} data-board-row={board.id} data-drop={drag.target?.id === board.id ? drag.target.after ? "after" : "before" : undefined} className={`research-board-row${research.active === board.id ? " active" : ""}${drag.dragging === board.id ? " dragging" : ""}`}>
        <button data-board-id={board.id} aria-current={research.active === board.id ? "page" : undefined} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onClick={() => research.open(board.id)} title={`${board.name} — Drag to reorder, or use Alt+↑/↓`}><ResearchIcon name="notebook" /><span>{board.name}</span></button>
        <button aria-label={`Rename ${board.name}`} onClick={() => setDialog({ mode: "Rename", id: board.id, name: board.name })}>✎</button>
        <button aria-label={`Delete ${board.name}`} onClick={() => setDialog({ mode: "Delete", id: board.id, name: board.name })}>×</button>
      </div>)}
    </div>{research.error && <p role="alert">{research.error}</p>}{dialog && <BoardDialog {...dialog} onCancel={() => setDialog(null)} onSubmit={async name => { if (dialog.mode === "Create") research.create(name); else if (dialog.mode === "Rename") { const board = research.boards.find(b => b.id === dialog.id); if (board) research.update({ ...board, name }); } else if (!await research.remove(dialog.id!)) return; setDialog(null); }} />}</div>;
}
