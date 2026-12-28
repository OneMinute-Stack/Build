import ColorSpectrum from "../ColorSpectrum";
import { ChevronDown, X } from "lucide-react";
import ColorVariableMenu, {
  type ColorVariableOption,
} from "./ColorVariableMenu";
import { useId, useRef, useState } from "react";
import { hexToHsv, hsvToHex } from "../../services/brandKit/color";

export default function BrandColorPicker({
  value,
  onChange,
  label,
  disabled = false,
  variables = [],
  zeroOpacity = false,
}: {
  zeroOpacity?: boolean;
  value: string;
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  variables?: ColorVariableOption[];
}) {
  const [editingHex, setEditingHex] = useState(false);
  const transparent = zeroOpacity || /^#[\da-f]{6}00$/i.test(value);
  const [variablesOpen, setVariablesOpen] = useState(false);
  const variableAnchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [color, setColor] = useState(() => hexToHsv(value.slice(0, 7)));
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  function update(next: typeof color) {
    if (disabled) return;
    setColor(next);
    onChange(
      hsvToHex(next.h, next.s, next.v) +
        (/^#[\da-f]{8}$/i.test(value) ? value.slice(7) : ""),
    );
  }
  return (
    <div
      className="brand-color-picker"
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <div
        className={`brand-variable-color${variables.length ? " has-variables" : ""}`}
      >
        <button
          disabled={disabled}
          ref={trigger}
          type="button"
          className="brand-color-swatch"
          aria-label={`${label} picker`}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => {
            setVariablesOpen(false);
            if (!open) setColor(hexToHsv(value.slice(0, 7)));
            setOpen((current) => !current);
          }}
        >
          <span
            style={{
              background: /^#([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(value)
                ? value
                : "transparent",
            }}
          />
        </button>
        <input
          disabled={disabled}
          spellCheck={false}
          aria-label={label}
          placeholder="#171717"
          value={transparent && !editingHex ? "Transparent" : value}
          onFocus={(event) => {
            setEditingHex(true);
            requestAnimationFrame(() => event.target.select());
          }}
          onBlur={() => setEditingHex(false)}
          onChange={(event) => {
            onChange(event.target.value);
            if (/^#([\da-f]{3}|[\da-f]{6})$/i.test(event.target.value))
              setColor(hexToHsv(event.target.value));
          }}
        />
        {variables.length > 0 && (
          <button
            ref={variableAnchor}
            type="button"
            className="color-variable-trigger"
            disabled={disabled}
            aria-label={`${label} saved variables`}
            title="Choose a saved variable"
            aria-haspopup="menu"
            aria-expanded={variablesOpen}
            onClick={() => {
              setOpen(false);
              setVariablesOpen((current) => !current);
            }}
          >
            <ChevronDown size={12} />
          </button>
        )}
      </div>
      {variablesOpen && !disabled && (
        <ColorVariableMenu
          label={label}
          options={variables}
          anchor={variableAnchor}
          onClose={() => setVariablesOpen(false)}
          onSelect={(color) => {
            setColor(hexToHsv(color));
            onChange(color);
          }}
        />
      )}
      {open && !disabled && (
        <div
          id={id}
          className="brand-color-controls"
          role="group"
          aria-label={`${label} color controls`}
        >
          <div className="brand-color-controls-heading">
            <span>{label}</span>
            <button
              type="button"
              aria-label={`Close ${label} picker`}
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <X size={14} />
            </button>
          </div>
          <ColorSpectrum label={label} color={color} onChange={update} />
        </div>
      )}
    </div>
  );
}
