import { useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import type { AgentReview } from "../../services/chat/review";
import { reviewFiles } from "../../services/chat/reviewFiles";
import "./AgentChangesReview.css";

export default function AgentChangesReview({ review, provider, returnFocus, onClose }: { review: AgentReview; provider: string; returnFocus?: HTMLElement | null; onClose: () => void }) {
  const files = useMemo(() => reviewFiles(review), [review]);
  const [selected, setSelected] = useState(files[0]?.id);
  const file = files.find(entry => entry.id === selected) ?? files[0];
  return <section className="agent-changes-review" aria-label="Review changes" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onClose(); returnFocus?.focus({ preventScroll: true }); } }}>
    <aside className="agent-review-files" aria-label="Changed files">
      <h2>Code Files</h2>
      <p>{files.length} {files.length === 1 ? "file" : "files"} · {provider}</p>
      <nav aria-label="Select a changed file">{files.map(entry => <button key={entry.id} type="button" aria-current={file?.id === entry.id ? "page" : undefined} onClick={() => setSelected(entry.id)}>
        <span>{entry.path}</span>
        <small>{entry.diff ? <><span className="agent-review-added">+{entry.added}</span><span className="agent-review-removed">−{entry.removed}</span></> : <span>No diff</span>}{["running", "inProgress"].includes(entry.status ?? "") && <span>Pending</span>}</small>
      </button>)}</nav>
    </aside>
    <div className="agent-review-main">
      <header className="agent-review-header"><div><h2>{file?.path ?? "Review changes"}</h2><p>Agent changes · Read-only</p></div><button type="button" onClick={onClose}><ArrowLeft size={14} />Back to chat</button></header>
      {file?.diff ? <div key={file.id} className="agent-review-code" tabIndex={0} aria-label={`Diff for ${file.path}`}>
        <div className="agent-review-lines">{file.lines.map((line, index) => <div key={index} className={`agent-review-line is-${line.kind}`}>
          <span className="agent-review-number" aria-hidden="true">{line.before}</span><span className="agent-review-number" aria-hidden="true">{line.after}</span>
          <span className="agent-review-sign" aria-hidden="true">{line.kind === "added" ? "+" : line.kind === "removed" ? "−" : ""}</span><code>{line.text || " "}</code>
        </div>)}</div>
      </div> : <p className="agent-review-empty">{file ? "No diff was provided for this file." : "No agent diff is available for this response."}</p>}
    </div>
  </section>;
}
