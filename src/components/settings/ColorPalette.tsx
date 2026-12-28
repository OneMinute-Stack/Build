import { useLayoutEffect, useRef, useState } from "react";
import { expandHex, hexToHsv, hsvToHex } from "../../services/brandKit/color";
import ColorSpectrum from "../ColorSpectrum";

type Props = { id: string; showLabel?: boolean; label: string; value: string; onChange: (hex: string) => void; onClose: () => void };

export default function ColorPalette({ id, showLabel, label, value, onChange, onClose }: Props) {
  const [color, setColor] = useState(() => hexToHsv(value));
  const [draft, setDraft] = useState(value.slice(1));
  const panel = useRef<HTMLDivElement>(null);
  const revealed = useRef(false);
  useLayoutEffect(() => {
    // Returning to Settings resumes layout effects. Keep the user's scroll position.
    if (revealed.current) return;
    panel.current?.scrollIntoView({ block: "nearest" });
    revealed.current = true;
  }, []);

  function edit(input: string, commit = false) {
    const hex = input.trim().replace(/^#/, "").toLowerCase();
    setDraft(hex);
    if ("#" + hex === hsvToHex(color.h, color.s, color.v)) return;
    if (/^[\da-f]{6}$/.test(hex) || (commit && /^[\da-f]{3}$/.test(hex))) {
      const next = expandHex("#" + hex);
      setColor(hexToHsv(next));
      if (next !== value) onChange(next);
      if (commit) setDraft(next.slice(1));
    } else if (commit) {
      setDraft(value.slice(1));
    }
  }

  return <div className="pref-palette" ref={panel} id={id}>
    {showLabel && <strong>{label}</strong>}
    <ColorSpectrum label={label} color={color} onChange={next => {
      const hex = hsvToHex(next.h, next.s, next.v);
      setColor(next);
      setDraft(hex.slice(1));
      if (value !== hex) onChange(hex);
    }} />
    <div className="pref-actions">
      <label className="pref-hex">
        <span style={{ backgroundColor: value }} />#
        <input aria-label={label + " hex color"} spellCheck={false} autoComplete="off" value={draft}
          onFocus={event => event.target.select()} onChange={event => edit(event.target.value)}
          onBlur={() => edit(draft, true)} onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
      </label>
      <button type="button" className="pref-action" onClick={onClose}>Done</button>
    </div>
  </div>;
}
