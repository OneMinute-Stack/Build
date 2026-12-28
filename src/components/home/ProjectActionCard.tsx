import CardSignature from "./CardSignature";
import HomeIcon, { type HomeIconName } from "./HomeIcon";

type ProjectActionCardProps = {
  title: string;
  description: string;
  icon: HomeIconName;
  shortcut: "O" | "N" | "G";
  disabled?: boolean;
  onClick: () => void;
};

export default function ProjectActionCard({ title, description, icon, shortcut, disabled, onClick }: ProjectActionCardProps) {
  return (
    <button className="project-action-card" type="button" disabled={disabled} onClick={onClick} aria-keyshortcuts={shortcut === "G" ? "Meta+Shift+G Control+Shift+G" : `Meta+${shortcut} Control+${shortcut}`}>
      <HomeIcon icon={icon} />
      <CardSignature shortcut={shortcut} />
      <span className="project-action-copy">
        <span className="project-action-title">{title}</span>
        <span className="project-action-description">{description}</span>
      </span>
    </button>
  );
}
