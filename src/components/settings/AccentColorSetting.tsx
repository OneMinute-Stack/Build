import { Check, Pipette } from "lucide-react";
import { useContext, useId, useRef, useState } from "react";
import { accentPresets } from "../../services/settings/accent";
import ColorPalette from "./ColorPalette";
import { Row, SettingsContext } from "./Controls";

export default function AccentColorSetting() {
  const { values: { accent }, change } = useContext(SettingsContext);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const custom = !Object.values(accentPresets).includes(accent);

  function close() {
    trigger.current?.focus();
    setOpen(false);
  }

  return <Row title="Accent color" description="Applies to Home, folders, tabs and controls. Shades adapt to the theme for contrast." stacked>
    <div className="pref-accents" role="group" aria-label="Accent color" onKeyDown={event => {
      if (open && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }}>
      <div className="pref-actions">
        {Object.entries(accentPresets).map(([name, value]) =>
          <button key={name} type="button" className="pref-accent" title={name} aria-label={name} aria-pressed={accent === value}
              style={{ backgroundColor: accent === value ? "var(--ws-accent)" : value }}
            onClick={() => { setOpen(false); change({ accent: value }); }}>
            {accent === value && <Check aria-hidden="true" />}
          </button>
        )}
        <button type="button" className="pref-action pref-custom-accent" ref={trigger}
          aria-label="Custom accent color" aria-expanded={open} aria-controls={id}
          onClick={() => {
            if (open) return close();
            setOpen(true);
          }}>
          {custom ? <span style={{ backgroundColor: accent }} /> : <Pipette aria-hidden="true" />}
          {custom ? accent.toUpperCase() : "Custom"}
        </button>
      </div>
      {open && <ColorPalette id={id} label="Accent" value={accent} onChange={accent => change({ accent })} onClose={close} />}
    </div>
  </Row>;
}
