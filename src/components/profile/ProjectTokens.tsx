import { useMemo, useState } from "react";
import { Box } from "lucide-react";
import { useProjectTokens } from "../../hooks/useProfile";
import type { Project } from "../../hooks/useProjectActions";
import { cachedPercentage, calendar, compact, providers, summarize, total, type Counts, type RequestCounts } from "../../services/profile";

type HoveredDay = { day: string; value: number | undefined; x: number; y: number; below: boolean };

function ActivityTooltip({ cell, counts }: { cell: HoveredDay; counts?: RequestCounts }) {
  const date = new Date(cell.day + "T12:00:00");
  const zone = new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
    .formatToParts(date).find(part => part.type === "timeZoneName")?.value;
  const missing = counts?.unattributed ?? 0;
  return <div role="tooltip" className="profile-day-tooltip" data-below={cell.below}
    style={{ left: `clamp(0px, ${cell.x}px - var(--tip-width) / 2, 100% - var(--tip-width))`, top: cell.y }}>
    <div><strong>{date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}</strong><small>{zone}</small></div>
    <div>Recorded tokens<strong>{cell.value?.toLocaleString() ?? "Unavailable"}</strong></div>
    <div>Captured requests<strong>{counts?.requests.toLocaleString() ?? "Unavailable"}</strong></div>
    {missing > 0 && <p>{missing.toLocaleString()} {missing === 1 ? "request" : "requests"} without attributable usage</p>}
  </div>;
}

function DailyActivity({ days, first, requests }: { days: Map<string, number>; first: string; requests: Map<string, RequestCounts> }) {
  const [hover, setHover] = useState<HoveredDay>();
  function show(target: HTMLElement, day: string, value: number | undefined) {
    const cell = target.getBoundingClientRect();
    const area = target.closest(".profile-activity")!.getBoundingClientRect();
    const top = target.closest(".profile-scroll")!.getBoundingClientRect().top;
    const below = cell.top - top < 156;
    setHover({ day, value, below, x: cell.left - area.left + cell.width / 2,
      y: (below ? cell.bottom + 8 : cell.top - 8) - area.top });
  }
  const years = useMemo(() => Array.from(new Set([...days.keys(), ...requests.keys()].map(day => Number(day.slice(0, 4))))).sort((a,b) => b - a), [days, requests]);
  const [selected, setSelected] = useState<number>();
  const year = selected && years.includes(selected) ? selected : years[0] ?? new Date().getFullYear();
  const { cells, months, weeks, peak } = useMemo(() => calendar(year, days), [year, days]);
  const columns = { gridTemplateColumns: "repeat(" + weeks + ", minmax(0, 1fr))" };
  return <section className="profile-activity">
    <header><h2>Daily activity</h2>{years.length > 1 ? <select aria-label="Activity year" value={year} onChange={event => setSelected(Number(event.target.value))}>
      {years.map(y => <option key={y}>{y}</option>)}
    </select> : <span>{year}</span>}</header>
    <div className="profile-calendar" onScroll={() => setHover(undefined)}>
      <div style={columns}>{months.map(month => <span key={month.name} style={{ gridColumn: month.column }}>{month.name}</span>)}</div>
      <div style={columns}>{cells.map(({ day, value, row, column }) => {
        const label = day + " · " + (days.has(day) ? value.toLocaleString() + " tokens" : "No recorded usage");
        return <i key={day} onPointerEnter={event => show(event.currentTarget, day, days.get(day))}
          onPointerLeave={() => setHover(undefined)} aria-label={label} role="img" style={{ gridColumn: column, gridRow: row }} data-level={value ? Math.ceil(value / peak * 4) : 0} />;
      })}</div>
    </div>
    {hover && <ActivityTooltip cell={hover} counts={requests.get(hover.day)} />}
    <footer><span>{first ? "Tracking since " + new Date(first + "T12:00:00").toLocaleDateString(undefined, { dateStyle: "medium" }) : "No tokens recorded yet"}</span>
      <span>Less {[0,1,2,3,4].map(level => <i key={level} data-level={level} />)} More</span></footer>
  </section>;
}

const formatMetric = (value: number | string | null) => typeof value === "number" ? compact.format(value) : value ?? "—";
const metrics = [
  ["Total tokens", total], ["Uncached input", (r: Counts) => r.input],
  ["Cached %", cachedPercentage], ["Output", (r: Counts) => r.output], ["Cached input", (r: Counts) => r.cached],
] as const;
const tableMetrics = [...metrics.slice(1), metrics[0]];
export default function ProjectTokens({ project, codex, claude }: { project: Project; codex: boolean; claude: boolean }) {
  const { rows, partial, error } = useProjectTokens(project.path, codex, claude);
  const data = useMemo(() => rows && summarize(rows), [rows]);
  return <>
    <header className="profile-heading"><div><h1>Project tokens</h1><p>Local session history for connected providers on this project. Totals can include earlier accounts on this device.</p></div>
      <span className="profile-project" title={project.path}><Box /><span>{project.name}</span></span></header>
    {!data ? <p role="status">{error ? "Couldn’t read this project’s usage records." : "Reading project usage…"}</p> : !data.models.length ? <p role="status">Historical usage is unavailable for this project. No readable token counts were found.</p> : <>
      {(partial || error || rows?.some(row => row.unattributed)) && <p role="status">Some usage is unavailable. Totals include only recorded tokens.</p>}
      <dl className="profile-card profile-metrics">{metrics.map(([name, get]) => <div key={name}><dt>{name}</dt><dd title={get(data.overall)?.toLocaleString() ?? "Unavailable"}>{formatMetric(get(data.overall))}</dd></div>)}</dl>
      <DailyActivity requests={data.requests} days={data.days} first={data.first} />
      <h2>Usage by model</h2>
      <div className="profile-table"><table><thead><tr><th>Provider / model</th>{tableMetrics.map(([name]) => <th key={name}>{name}</th>)}</tr></thead>
        <tbody>{data.models.map(row => <tr key={row.provider + ":" + row.model}>
          <td><div><span className={"chat-model-logo chat-model-logo-" + row.provider} /><strong>{providers[row.provider]}</strong>{row.model}</div></td>
          {tableMetrics.map(([name,get]) => <td key={name} title={get(row)?.toLocaleString() ?? "Unavailable"}>{formatMetric(get(row))}</td>)}
        </tr>)}</tbody></table></div>
    </>}
  </>;
}
