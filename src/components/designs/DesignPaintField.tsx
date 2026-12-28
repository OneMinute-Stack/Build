import { gradientStops, type DesignGradient, type GradientStop } from '../../services/designs/gradients';
import { expandHex } from '../../services/brandKit/color';
import { ColorField, NumberField } from './DesignFields';
import type { ColorVariableOption } from './ColorVariableMenu';

export default function DesignPaintField({ label, value, gradient, disabled, variables, onChange }: { label: string; value: string; gradient?: DesignGradient; disabled: boolean; variables: ColorVariableOption[]; onChange: (color: string, gradient?: DesignGradient, historyGroup?: string) => void }) {
  const mode = gradient ? gradient.type ?? 'linear' : 'solid';
  const stops = gradient ? gradientStops(gradient) : [{ color: value, offset: 0 }, { color: `${expandHex(value).slice(0, 7)}00`, offset: 1 }];
  const setStops = (next: GradientStop[], group?: string) => onChange(value, gradient?.type === 'radial' ? { ...gradient, stops: next } : { type: 'linear', angle: gradient ? gradient.angle : 180, stops: next }, group);
  return <>
    <label>Paint<select aria-label={`${label} paint type`} disabled={disabled} value={mode} onChange={event => onChange(value, event.target.value === 'solid' ? undefined : event.target.value === 'radial' ? { type: 'radial', centerX: .5, centerY: .5, radius: .5, stops } : { type: 'linear', angle: 180, stops })}><option value="solid">Solid</option><option value="linear">Linear gradient</option><option value="radial">Radial gradient</option></select></label>
    {!gradient ? <ColorField label={label} value={value} variables={variables} disabled={disabled} onChange={(color, group) => onChange(color, undefined, group)} /> : <>
      {gradient.type === 'radial' ? <div className="inspector-pair">{(['centerX', 'centerY', 'radius'] as const).map(key => <NumberField key={key} label={`${label} gradient ${key === 'centerX' ? 'center X' : key === 'centerY' ? 'center Y' : 'radius'} (%)`} prefix={key === 'centerX' ? 'X' : key === 'centerY' ? 'Y' : 'Radius'} value={gradient[key] * 100} min={key === 'radius' ? 1 : 0} max={key === 'radius' ? 200 : 100} disabled={disabled} onChange={number => onChange(value, { ...gradient, [key]: number / 100 })} />)}</div> : <NumberField label={`${label} gradient angle`} prefix="Angle" value={gradient.angle} min={0} max={360} disabled={disabled} onChange={angle => onChange(value, { type: 'linear', angle, stops })} />}
      {stops.map((stop, index) => <div key={index}><ColorField label={`${label} stop ${index + 1}`} value={stop.color} variables={variables} disabled={disabled} onChange={(color, group) => setStops(stops.map((entry, i) => i === index ? { ...entry, color } : entry), group)} /><div className="inspector-pair"><NumberField label={`${label} stop ${index + 1} position (%)`} prefix="Position" value={stop.offset * 100} min={0} max={100} disabled={disabled} onChange={position => setStops(stops.map((entry, i) => i === index ? { ...entry, offset: position / 100 } : entry).sort((a, b) => a.offset - b.offset))} /><button disabled={disabled || stops.length <= 2} aria-label={`Remove ${label} stop ${index + 1}`} onClick={() => setStops(stops.filter((_, i) => i !== index))}>Remove stop</button></div></div>)}
      <button disabled={disabled || stops.length >= 16} onClick={() => setStops([...stops, { color: stops[0].color, offset: .5 }].sort((a, b) => a.offset - b.offset))}>Add color stop</button>
    </>}
  </>;
}
