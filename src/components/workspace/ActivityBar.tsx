import { Palette } from "lucide-react";
import { useActivityBarOrder } from "../../hooks/useActivityBarOrder";
import BrowserIcon from "../browser/BrowserIcon";
import DevicesIcon from "../devices/DevicesIcon";
import ResearchIcon from "../research/ResearchIcon";
import ProfileAvatar from "./ProfileAvatar";
import ActivityBarButton from "./ActivityBarButton";

import { workspaceTools, type WorkspaceTool } from "../../services/workspaceTools";

export default function ActivityBar({ browserRunning, deviceRunning, active, onSelect, avatarUrl, showTooltips = active === null }: { browserRunning?: boolean; deviceRunning?: boolean; showTooltips?: boolean; avatarUrl?: string | null; active: WorkspaceTool | null; onSelect: (tool: WorkspaceTool) => void }) {
  const reorder = useActivityBarOrder();
  function button(tool: WorkspaceTool, index: number) {
      const { title, description } = workspaceTools[tool];
      const testing = tool === "browser" ? browserRunning : tool === "devices" && deviceRunning;
      return <ActivityBarButton className={`${reorder.drag?.id === tool ? "activity-dragging" : ""} ${reorder.target?.id === tool ? reorder.target.after ? "activity-drop-after" : "activity-drop-before" : ""}`} key={tool} id={tool} shortcut={tool === "settings" || tool === "profile" ? undefined : index + 1} title={testing ? title + " · Agent testing in progress" : title} description={description} active={active === tool} showTooltip={showTooltips} onClick={() => onSelect(tool)}>
        {tool === "profile" ? <ProfileAvatar src={avatarUrl} /> : tool === "devices" || tool === "browser" ? <span className="activity-preview-icon">
          {tool === "devices" ? <DevicesIcon /> : <BrowserIcon />}
          {testing && <span className="preview-activity-pulse" aria-hidden="true" />}
        </span> : tool === "research" ? <ResearchIcon name="board" /> : tool === "designs" ? <Palette strokeWidth={1.5} aria-hidden="true" /> : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {tool === "explorer" && <><path d="M14 3H8a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V10l-7-7Z M14 3v5a2 2 0 0 0 2 2h5" /><path d="M3 7v12a3 3 0 0 0 3 3h11" /></>}
          {tool === "sourceControl" && <><circle cx="6" cy="18" r="3" /><circle cx="18" cy="6" r="3" /><path d="M6 3v12m3 3a9 9 0 0 0 9-9" /></>}
          {tool === "search" && <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>}
          {tool === "settings" && <><path d="M10 3h4l.6 2.4 2 1.2 2.4-.7 2 3.5-1.8 1.7v2l1.8 1.7-2 3.5-2.4-.7-2 1.2L14 21h-4l-.6-2.2-2-1.2-2.4.7-2-3.5 1.8-1.7v-2L3 9.4l2-3.5 2.4.7 2-1.2L10 3Z" /><circle cx="12" cy="12" r="2.5" /></>}
        </svg>}
      </ActivityBarButton>;
  }
  return <nav className="activity-bar" aria-label="Workspace tools">
    <div className={`activity-bar-top${reorder.drag ? " is-dragging" : ""}`} onPointerDown={reorder.onPointerDown} onPointerMove={reorder.onPointerMove} onPointerUp={reorder.onPointerUp} onPointerCancel={reorder.onPointerCancel} onLostPointerCapture={reorder.onPointerCancel} onClickCapture={reorder.onClickCapture} onKeyDown={reorder.onKeyDown}>
      {reorder.order.map(button)}
    </div>
    {reorder.drag && <span className="activity-drag-preview" aria-hidden="true" style={{ left: reorder.drag.x + 14, top: reorder.drag.y + 14 }}>{workspaceTools[reorder.drag.id].title}</span>}
    <div className="activity-bar-bottom">{(["settings", "profile"] as const).map(button)}</div>
  </nav>;
}
