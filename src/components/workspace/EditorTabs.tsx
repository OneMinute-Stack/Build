import { Palette, SwatchBook, Component } from "lucide-react";
import DevicesIcon from "../devices/DevicesIcon";
import ResearchIcon from "../research/ResearchIcon";
import FileIcon from "./FileIcon";
import type { FileTab } from "../../services/workspace";
import type { ReactNode, Ref } from "react";
import type { useFileTabDrag } from "../../hooks/useFileTabDrag";
import { useTabNavigation } from "../../hooks/useTabNavigation";
import { adjacentTabIndex } from "../../services/tabNavigation";
export default function EditorTabs({ tabs, active, onSelect, onClose, tabBarRef, dropX, fileDrag, actions, navigationEnabled = true }: { actions?: ReactNode; tabs: FileTab[]; active: string | null; onSelect: (path: string, viaShortcut?: boolean) => void; onClose: (path: string) => void; tabBarRef?: Ref<HTMLDivElement>; dropX?: number; fileDrag?: ReturnType<typeof useFileTabDrag>; navigationEnabled?: boolean }) {
  const selected = useTabNavigation(tabs, active, id => onSelect(id, true), navigationEnabled && !fileDrag?.drag);
  const insertionX = fileDrag?.drop?.x ?? dropX;
  const tabList = <div ref={fileDrag?.tabBar ?? tabBarRef} className={`editor-tabs${insertionX !== undefined ? " file-drop-active" : ""}`} role="tablist" aria-label="Open files"
    onPointerDown={fileDrag?.onPointerDown} onPointerMove={fileDrag?.onPointerMove} onPointerUp={fileDrag?.onPointerUp} onPointerCancel={fileDrag?.onPointerCancel} onLostPointerCapture={fileDrag?.onPointerCancel} onClickCapture={fileDrag?.onClickCapture}>
    {insertionX !== undefined && <span className="editor-tab-drop-indicator" style={{ left: insertionX }} />}
    {tabs.map((tab, index) => <div ref={active === tab.id ? selected : undefined} data-tab-path={tab.id} data-tab-kind={tab.kind} data-dragging={fileDrag?.drag?.path === tab.id || undefined} className={`editor-tab ${active === tab.id ? "active" : ""}`} key={tab.id}>
      <button role="tab" aria-selected={active === tab.id} tabIndex={active === tab.id ? 0 : -1} title={tab.kind === "devices" || tab.kind === "diff" || tab.kind === "brand-kit" || tab.kind === "design-components" ? tab.title : tab.id} onClick={() => onSelect(tab.id)} onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const next = event.key === "ArrowRight" ? adjacentTabIndex(index, tabs.length, 1) : event.key === "ArrowLeft" ? adjacentTabIndex(index, tabs.length, -1) : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
        if (next < 0) return;
        event.preventDefault(); onSelect(tabs[next].id);
        event.currentTarget.closest('[role="tablist"]')?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
      }}>{tab.kind === "devices" ? <DevicesIcon /> : tab.kind === "design-components" ? <Component size={16} /> : tab.kind === "brand-kit" ? <SwatchBook size={16} /> : tab.kind === "design" ? <Palette size={16} /> : tab.kind === "research" ? <ResearchIcon /> : <FileIcon name={tab.kind === "diff" ? tab.title.replace(/ \((Index|Changes)\)$/, "") : tab.title} />}{tab.title}{tab.dirty && <span className="dirty-dot" aria-label="Unsaved changes">●</span>}</button>
      <button className="close-tab" aria-label={`Close ${tab.title}`} disabled={tab.saving} onClick={() => onClose(tab.id)}>{tab.saving ? "…" : "×"}</button>
    </div>)}
  </div>;
  return actions ? <div className="editor-header">{tabList}<div className="editor-header-actions">{actions}</div></div> : tabList;
}
