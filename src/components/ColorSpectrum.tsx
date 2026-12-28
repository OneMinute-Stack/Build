import type { PointerEvent } from "react";
import "./ColorSpectrum.css";

type HSV = { h: number; s: number; v: number };
type Props = { label: string; color: HSV; onChange: (next: HSV) => void };

const clamp = (value: number) => Math.max(0, Math.min(1, value));

export default function ColorSpectrum({ label, color, onChange }: Props) {
  function pick(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    onChange({
      h: color.h,
      s: clamp((event.clientX - bounds.left) / bounds.width),
      v: 1 - clamp((event.clientY - bounds.top) / bounds.height),
    });
  }

  return <>
    <div className="brand-color-plane" tabIndex={0} role="group"
      aria-label="Color saturation and brightness. Use arrow keys to adjust."
      style={{ backgroundColor: `hsl(${color.h} 100% 50%)` }}
      onKeyDown={event => {
        const step = event.shiftKey ? 0.1 : 0.01;
        const dx = event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0;
        const dy = event.key === "ArrowUp" ? step : event.key === "ArrowDown" ? -step : 0;
        if (!dx && !dy) return;
        event.preventDefault();
        event.stopPropagation();
        onChange({ h: color.h, s: clamp(color.s + dx), v: clamp(color.v + dy) });
      }}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pick(event);
      }}
      onPointerMove={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) pick(event);
      }}
    >
      <span style={{ left: `${color.s * 100}%`, top: `${(1 - color.v) * 100}%` }} />
    </div>
    <input aria-label={`${label} hue`} className="brand-color-hue" type="range" min={0} max={359}
      value={Math.round(color.h)} onChange={event => onChange({ ...color, h: Number(event.target.value) })} />
  </>;
}
