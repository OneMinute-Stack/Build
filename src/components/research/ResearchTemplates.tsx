import { useEffect, useState } from "react";
import { Info } from "lucide-react";
import { listTemplates, type ResearchBoard } from "../../services/research";
import ResearchTemplateCard from "./ResearchTemplateCard";

export default function ResearchTemplates({ workspace, onUse }: { workspace: string; onUse: (template: ResearchBoard) => void }) {
  const [templates, setTemplates] = useState<ResearchBoard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setLoading(true); setError("");
    listTemplates(workspace).then(boards => { if (live) setTemplates(boards); })
      .catch(reason => { if (live) setError(String(reason)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [workspace]);
  return <section className="research-references research-templates" aria-label="Templates">
    <header className="research-templates-heading">
      <div>
        <h1>Research templates</h1>
        <p>A starting point for your next research.</p>
      </div>
    <p className="research-template-notice">
      <Info size={14} strokeWidth={1.75} aria-hidden="true" />
      Example data is for reference only and may be outdated or inaccurate.
    </p>
    </header>
    <div className="research-template-count">All templates <span>{templates.length}</span></div>
    {loading && <p role="status">Loading templates…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && !templates.length && <p>No saved templates yet.</p>}
    <div className="research-template-grid">{templates.map(template => <ResearchTemplateCard key={template.id} template={template} onUse={onUse} />)}</div>
  </section>;
}
