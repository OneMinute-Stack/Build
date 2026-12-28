import { Check, ChevronDown } from "lucide-react";
import { createContext, useContext, type ReactNode } from "react";
import { choices, defaults, type Preferences } from "../../services/settings/preferences";

export const SettingsContext = createContext<{ values: Preferences; change: (patch: Partial<Preferences>) => void }>({ values: defaults, change: () => {} });
export function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section className="pref-group"><h3>{title}</h3><div>{children}</div></section>;
}
export function Row({ title, description, children, stacked }: { title: string; description?: ReactNode; children: ReactNode; stacked?: boolean }) {
  return <div className={`pref-row${stacked ? " pref-stack" : ""}`}><div className="pref-copy"><strong>{title}</strong>{description && <p>{description}</p>}</div>{children}</div>;
}
type Field<T> = { [K in keyof Preferences]: Preferences[K] extends T ? K : never }[keyof Preferences];
type Props = { title: string; description?: string };
export function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return <button type="button" className="pref-switch" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}><span /></button>;
}
export function Toggle({ field, ...props }: Props & { field: Field<boolean> }) {
  const { values, change } = useContext(SettingsContext);
  return <Row {...props}><Switch label={props.title} checked={values[field]} onChange={value => change({ [field]: value })} /></Row>;
}
export function Select({ field, options, ...props }: Props & { field: Field<number|string>; options?: (string | number | { value: string | number; label: string })[] }) {
  const { values, change } = useContext(SettingsContext);
  const items = options ?? choices[field as keyof typeof choices];
  return <Row {...props}><div className="pref-select"><select aria-label={props.title} value={values[field]} onChange={e => change({ [field]: typeof values[field] === "number" ? Number(e.target.value) : e.target.value })}>
    {items.map(item => typeof item === "object" ? <option key={item.value} value={item.value}>{item.label}</option> : <option key={item}>{item}</option>)}
  </select><ChevronDown aria-hidden="true" /></div></Row>;
}
export function Choice({ field, options, label, children }: { field: "startup" | "theme"; options: string[]; label: string; children: (option: string) => ReactNode }) {
  const { values, change } = useContext(SettingsContext);
  return <div className="pref-choices" role="group" aria-label={label}>{options.map(option => <button type="button" key={option} aria-pressed={values[field] === option} onClick={() => change({ [field]: option })}>
    {children(option)}<span>{option}{values[field] === option && <Check aria-hidden="true" />}</span>
  </button>)}</div>;
}
