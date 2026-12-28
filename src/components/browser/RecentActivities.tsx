import { useState } from "react";
import { ChevronRight, CornerDownLeft, History } from "lucide-react";
import type { BrowserActivity } from "../../services/browserHistory";
import BrowserIcon from "./BrowserIcon";
import BrowserSiteIcon from "./BrowserSiteIcon";

type Props = {
  activities: BrowserActivity[];
  onOpen: (url: string) => void;
  onRemove: (url: string) => void;
};

const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

export default function RecentActivities({ activities, onOpen, onRemove }: Props) {
  const [expanded, setExpanded] = useState(false);
  const entries = expanded ? activities : activities.slice(0, 4);
  return (
    <section className="browser-recent" data-expanded={expanded} aria-label={expanded ? "History" : "Recently visited"}>
      <header>
        <h2>{expanded ? "History" : "Recently visited"}</h2>
        {(expanded || entries.length > 0) && <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Back to recent" : "View history"}
          <ChevronRight size={12} aria-hidden="true" />
        </button>}
      </header>
      {entries.length === 0 ? (
        <p className="browser-recent-empty">
          <History size={24} aria-hidden="true" />
          Pages you visit will appear here.
        </p>
      ) : <ul>{entries.map(activity => {
        const date = new Date(activity.visitedAt);
        return (
          <li key={activity.url}>
            <button className="browser-recent-open" onClick={() => onOpen(activity.url)} title={activity.url}>
              <BrowserSiteIcon url={activity.url} />
              <span className="browser-recent-details">
                <span>{activity.title}</span>
                <small>{expanded ? activity.url : new URL(activity.url).hostname.replace(/^www\./, "")}</small>
              </span>
              <time dateTime={date.toISOString()} title={date.toLocaleString()}>
                {expanded ? date.toLocaleDateString() : shortDate.format(date)}
              </time>
              {!expanded && <CornerDownLeft className="browser-recent-enter" size={16} aria-hidden="true" />}
            </button>
            {expanded && <button className="browser-recent-delete" aria-label={`Delete ${activity.title} from history`} title="Delete from history" onClick={() => onRemove(activity.url)}>
              <BrowserIcon name="trash" />
            </button>}
          </li>
        );
      })}</ul>}
    </section>
  );
}
