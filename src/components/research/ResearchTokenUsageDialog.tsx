import { useId } from "react";
import { X } from "lucide-react";
import { useModalDialog } from "../../hooks/useModalDialog";
import { useResearchTokenUsage } from "../../hooks/useResearchTokenUsage";
import type { LoadResearchTokenUsage } from "../../services/researchAI/tokenUsage";
import "./ResearchTokenUsageDialog.css";

export default function ResearchTokenUsageDialog({ turnId, load, onClose }: { turnId?: string; load?: LoadResearchTokenUsage; onClose: () => void }) {
  const ref = useModalDialog();
  const title = useId();
  function close() { ref.current?.close(); onClose(); }
  const { data, error } = useResearchTokenUsage(turnId, load);
  const usage = data?.usage;
  const cached = usage?.cached_input_tokens ?? 0;
  const percentage = usage && usage.input_tokens > 0 ? Math.min(100, cached / usage.input_tokens * 100) : 0;
  const number = (value: number | null) => value === null ? "Not reported" : value.toLocaleString();
  const metrics: [string, number | null][] = usage ? [
    ["Prompt tokens", usage.input_tokens], ["Response tokens", usage.output_tokens],
    ...(cached > 0 ? [["Cached input", cached], ["Uncached input", Math.max(0, usage.input_tokens - cached)]] as [string, number][] : []),
    ...(usage.cache_write_input_tokens !== null && (cached > 0 || usage.cache_write_input_tokens > 0) ? [["Cache writes", usage.cache_write_input_tokens]] as [string, number][] : []),
    ...(usage.reasoning_output_tokens !== null ? [["Reasoning tokens", usage.reasoning_output_tokens]] as [string, number | null][] : []),
    ["Total tokens", usage.total_tokens ?? usage.input_tokens + usage.output_tokens],
  ] : [];
  return <dialog ref={ref} className="unsaved-dialog research-token-dialog" aria-labelledby={title} onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }} onKeyDown={event => event.stopPropagation()}>
    <header><h2 id={title}>Token usage</h2><button type="button" aria-label="Close token usage" onClick={close}><X aria-hidden="true" /></button></header>
    {data?.model && <p className="research-token-model">{data.model}</p>}
    <div aria-live="polite">
      {error ? <p role="alert">Could not load token usage. {error}</p> : !data ? <p>Loading token usage…</p> : !usage ? <p>Token usage was not reported for this response.</p> : <>
        {cached > 0 && <section className="research-token-cache" aria-label="Input served from cache">
          <div><span>Input served from cache</span><strong>{percentage.toFixed(2)}%</strong></div>
          <progress value={percentage} max={100} aria-label="Cached input percentage" />
          <p>{number(cached)} of {number(usage.input_tokens)} prompt tokens reused from cache.</p>
        </section>}
        <dl className="research-token-metrics">{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{number(value)}</dd></div>)}</dl>
        <p className="research-token-note">Usage includes model calls reported for this response.{usage.reasoning_output_tokens !== null && " Reasoning tokens are included in response tokens."}</p>
      </>}
    </div>
  </dialog>;
}
