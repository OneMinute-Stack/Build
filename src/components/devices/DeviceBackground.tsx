import { useState } from "react";
import { Check, Pause, Play, Plus, RotateCcw, X } from "lucide-react";
import { defaultBackground, intensities, scenes, speeds, type Background } from "../../services/devices";
import CreativePreview from "../designs/creative/CreativePreview";
import "./DeviceBackground.css";

const tints = ["", "#779fff", "#ae87f9", "#f186aa", "#f8af68", "#54d2aa"];
const tintNames = ["Neutral", "Blue", "Violet", "Rose", "Amber", "Mint"];
const palette = [
  "#e57074", "#e89463", "#ebc945", "#a9d863", "#42d995", "#44ddd9", "#50b5f3", "#627df5", "#aa76f1", "#ec74d1",
  "#ffc5ba", "#ffd2a2", "#f6eb9f", "#dcf5ba", "#acf2ce", "#b7f7f6", "#a5dbfb", "#a1adfa", "#d5baff", "#f6bddf",
];

export function Backdrop({ scene, live, intensity, tint, speed }: Background) {
  return <div className="device-light" data-scene={scene} aria-hidden="true" style={{ opacity: intensities[intensity] }}>
    {live && intensity > 0 && <CreativePreview background="#00000000" mode="dark" code={{
      id: "mesh-gradient", version: 1, colors: ["#0c182f", "#236b70", "#52408b", "#122953"], intensity: .46, speed: .15 * speeds[speed],
    }} />}
    {tint && <div style={{ background: `radial-gradient(ellipse 66% 66%, ${tint}78, ${tint}42, ${tint}0a)` }} />}
  </div>;
}

function StepSlider({ label, value, labels, onChange }: {
  label: string; value: number; labels: string[]; onChange: (index: number) => void;
}) {
  const max = labels.length - 1;
  return <label className="device-slider">
    {label}
    <span className="device-scale">
      <span className="device-track">
        <span style={{ width: (100 * value / max) + "%" }} />
        {labels.map((text, i) => <i key={text} style={{ left: (100 * i / max) + "%" }} />)}
      </span>
      <input aria-label={label} type="range" min={0} max={max} step={1} value={value} aria-valuetext={labels[value]} onChange={event => onChange(event.target.valueAsNumber)} />
    </span>
    <span>{labels[value]}</span>
  </label>;
}

export default function BackgroundSettings({ value, onChange, onClose }: {
  value: Background; onChange: (value: Background) => void; onClose: () => void;
}) {
  const [more, setMore] = useState(false);
  function update(changes: Partial<Background>) { onChange({ ...value, ...changes }); }
  function swatch(color: string, name: string) {
    return <button key={color} title={name} aria-label={name} aria-pressed={value.tint === color} onClick={() => update({ tint: color })}>
      <span style={{ backgroundColor: color }} />
    </button>;
  }
  return <div className="device-settings" onKeyDown={event => {
    if (event.key === "Escape") more ? setMore(false) : onClose();
  }}>
    {more && <section className="device-palette">
      <header>Choose a tint<button aria-label="Close palette" onClick={() => setMore(false)}><X size={16} /></button></header>
      <div className="device-swatches">{palette.map(color => swatch(color, "Tint " + color))}</div>
    </section>}
    <section aria-label="Background settings" className="device-background">
      <header>
        <h3>Background</h3>
        <button onClick={() => { onChange(defaultBackground); setMore(false); }}><RotateCcw size={14} /> Reset</button>
        <button aria-label="Close background settings" onClick={onClose}><X size={18} /></button>
      </header>
      <div className="device-scenes">
        {scenes.map(scene => <button key={scene} aria-pressed={scene === value.scene} onClick={() => update({ scene, live: scene === "Aurora" })}>
          <span data-scene={scene}>{scene === value.scene && <Check size={16} strokeWidth={3} />}</span>
          {scene}
        </button>)}
      </div>
      <hr />
      <div className="device-tint">Tint
        <div className="device-swatches">
          {tints.map((color, i) => swatch(color, tintNames[i] + " tint"))}
          <button title="More colors" aria-label="More colors" aria-expanded={more} aria-pressed={!tints.includes(value.tint)} onClick={() => setMore(!more)}>
            <span style={{ background: !tints.includes(value.tint) ? value.tint : undefined }}><Plus size={14} /></span>
          </button>
        </div>
      </div>
      <StepSlider label="Intensity" value={value.intensity} labels={["0%", "25%", "50%", "75%", "100%"]} onChange={intensity => update({ intensity })} />
      <hr />
      <div className="device-motion">Motion
        <div>
          <button aria-pressed={!value.live} onClick={() => update({ live: false })}><Pause size={14} />Still</button>
          <button aria-pressed={value.live} onClick={() => update({ live: true })}><Play size={14} />Live</button>
        </div>
      </div>
      <StepSlider label="Speed" value={value.speed} labels={speeds.map(speed => speed + "×")} onChange={speed => update({ speed, live: true })} />
    </section>
  </div>;
}
