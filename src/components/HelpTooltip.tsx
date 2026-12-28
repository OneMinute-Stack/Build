import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleHelp } from "lucide-react";
import "./HelpTooltip.css";

export default function HelpTooltip({ label, className, children }: { label: string; className: string; children: string }) {
  const id = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  function show() {
    const rect = anchor.current!.getBoundingClientRect();
    setPosition({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 248)), top: rect.bottom + 8 });
  }
  useEffect(() => {
    if (!position) return;
    const close = () => setPosition(null);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => { window.removeEventListener("resize", close); window.removeEventListener("scroll", close, true); };
  }, [position]);
  return <>
    <button ref={anchor} type="button" className={className} aria-label={label} aria-describedby={position ? id : undefined}
      onMouseEnter={show} onMouseLeave={() => { if (document.activeElement !== anchor.current) setPosition(null); }}
      onFocus={show} onBlur={() => setPosition(null)} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setPosition(null); } }}>
      <CircleHelp size={14} aria-hidden="true" />
    </button>
    {position && createPortal(<div id={id} role="tooltip" className="help-tooltip" style={position}>
      {children}
    </div>, anchor.current!.closest(".workspace") ?? document.body)}
  </>;
}
