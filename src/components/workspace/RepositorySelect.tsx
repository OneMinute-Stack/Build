import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useContextMenuFocus } from "../../hooks/useContextMenuFocus";
import type { GitRepository } from "../../services/git";
import HomeIcon from "../home/HomeIcon";

type Props = { repositories: GitRepository[]; value: string | null; disabled: boolean; onChange: (path: string) => void };
type Position = { x: number; y: number; width: number };
function RepositoryOptions({ repositories, value, position, anchor, id, onSelect, onClose }: Omit<Props, "disabled" | "onChange"> & { position: Position; anchor: RefObject<HTMLButtonElement | null>; id: string; onSelect: (path: string) => void; onClose: () => void }) {
  const { ref, position: fitted } = useContextMenuFocus(position.x, position.y, onClose, anchor);
  function dismiss() { onClose(); anchor.current?.focus(); }
  return <div ref={ref} id={id} className="scm-repository-menu" role="listbox" aria-label="Repositories" style={{ ...fitted, width: position.width }} onKeyDown={event => {
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); dismiss(); return; }
    if (event.key === "Tab") { dismiss(); return; }
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'));
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : event.key === "ArrowDown" ? (index + 1) % items.length : event.key === "ArrowUp" ? (index - 1 + items.length) % items.length : -1;
    if (next >= 0) { event.preventDefault(); items[next]?.focus(); }
    else if (event.key.length === 1 && /\S/.test(event.key) && !event.ctrlKey && !event.metaKey) {
      const match = repositories.findIndex((repo, i) => i > index && repo.name.toLowerCase().startsWith(event.key.toLowerCase()));
      const fallback = repositories.findIndex(repo => repo.name.toLowerCase().startsWith(event.key.toLowerCase()));
      if (match >= 0 || fallback >= 0) { event.preventDefault(); items[match >= 0 ? match : fallback]?.focus(); }
    }
  }}>
    {repositories.map(repo => <button key={repo.path} role="option" aria-selected={repo.path === value} tabIndex={-1} title={repo.path} onClick={() => { onSelect(repo.path); dismiss(); }}><HomeIcon icon="folder" /><span className="scm-repository-copy"><span>{repo.name}</span><small>{repo.path}</small></span><span className="scm-repository-check" aria-hidden="true">{repo.path === value ? "✓" : ""}</span></button>)}
  </div>;
}
export default function RepositorySelect({ repositories, value, disabled, onChange }: Props) {
  const anchor = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [position, setPosition] = useState<Position | null>(null);
  useEffect(() => { if (disabled) setPosition(null); }, [disabled]);
  const selected = repositories.find(repo => repo.path === value);
  function open() {
    if (disabled) return;
    const rect = anchor.current!.getBoundingClientRect();
    setPosition({ x: rect.left, y: rect.bottom + 6, width: rect.width });
  }
  return <div className="scm-repository"><span id={`${id}-label`}>Repository</span><button ref={anchor} className="scm-repository-trigger" aria-labelledby={`${id}-label ${id}-value`} aria-haspopup="listbox" aria-expanded={!!position && !disabled} aria-controls={position && !disabled ? id : undefined} disabled={disabled} title={selected?.path} onClick={() => position ? setPosition(null) : open()} onKeyDown={event => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); open(); } }}><HomeIcon icon="folder" /><span id={`${id}-value`}>{selected?.name ?? "Select repository"}</span><svg className="scm-repository-chevron" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m6 8 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
    {position && !disabled && <RepositoryOptions repositories={repositories} value={value} position={position} anchor={anchor} id={id} onSelect={path => { if (path !== value) onChange(path); }} onClose={() => setPosition(null)} />}
  </div>;
}
