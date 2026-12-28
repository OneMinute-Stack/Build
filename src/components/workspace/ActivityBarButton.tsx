import type { ReactNode } from "react";

type Props = {
  id: string;
  className?: string;
  title: string;
  shortcut?: number;
  description: string;
  active: boolean;
  showTooltip: boolean;
  onClick: () => void;
  children: ReactNode;
};

export default function ActivityBarButton({ id, className, title, shortcut, description, active, showTooltip, onClick, children }: Props) {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const keys = shortcut && (mac ? `⌘${shortcut}` : `Ctrl+${shortcut}`);
  return <button data-activity-id={id} aria-keyshortcuts={shortcut ? `${mac ? "Meta" : "Control"}+${shortcut}` : undefined} title={!showTooltip && keys ? `${title} (${keys})` : undefined} className={className} aria-label={title} aria-describedby={showTooltip ? `${id}-tooltip` : undefined} aria-pressed={active} onClick={onClick}>
    {children}
    {showTooltip && <span id={`${id}-tooltip`} className="activity-tooltip" role="tooltip">
      <span className="activity-tooltip-title">{title}{keys && <span className="activity-tooltip-description"> · {keys}</span>}</span>
      <span className="activity-tooltip-description">{description}</span>
    </span>}
  </button>;
}
