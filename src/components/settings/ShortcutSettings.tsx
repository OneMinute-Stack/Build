import { useContext, useState } from "react";
import { RotateCcw, Search } from "lucide-react";
import { useActivityOrder } from "../../hooks/useActivityBarOrder";
import { defaults } from "../../services/settings/preferences";
import { bindings, displayKeys, nativeShortcuts, pageShortcuts, shortcutConflict, shortcuts, shortcutValue, type Binding } from "../../services/settings/shortcuts";
import { Group, Row, SettingsContext } from "./Controls";

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
function Keys({ value }: { value: string }) {
  return <span className="pref-keys">{displayKeys(value, mac).map(key => <kbd key={key}>{key}</kbd>)}</span>;
}
export default function ShortcutSettings() {
  const { values, change } = useContext(SettingsContext);
  const [query, setQuery] = useState("");
  const [record, setRecord] = useState<Binding>();
  const [error, setError] = useState("");
  const matches = (name: string, value: string) => (name + " " + displayKeys(value, mac).join("+")).toLowerCase().includes(query.trim().toLowerCase());
  const editable = shortcuts.filter(key => matches(bindings[key], values[key]));
  const order = useActivityOrder();
  const fixed = [...pageShortcuts(order), ...nativeShortcuts].filter(([name, value]) => matches(name, value));
  return <>
    <label className="pref-search"><Search /><input type="search" aria-label="Search shortcuts" placeholder="Search shortcuts" value={query} onChange={e => setQuery(e.target.value)} /></label>
    {!editable.length && !fixed.length && <p>No matching shortcuts.</p>}
    {!!editable.length && <Group title="Workspace">{editable.map(key => <Row key={key} title={bindings[key]} description={record === key ? error || "Press a new combination or Escape to cancel." : undefined}>
      <div className="pref-actions">
        {values[key] !== defaults[key] && <button className="pref-icon" aria-label={`Reset ${bindings[key]}`} disabled={!!shortcutConflict(defaults[key], key, values, order)} onClick={() => change({ [key]: defaults[key] })}><RotateCcw /></button>}
        <button className="pref-action" aria-label={`Change ${bindings[key]}`} aria-pressed={record === key} data-recording-shortcut={record === key || undefined}
          onClick={e => { e.currentTarget.focus(); setRecord(key); setError(""); }} onBlur={() => setRecord(undefined)}
          onKeyDown={e => {
            if (record !== key || e.key === "Tab") return;
            e.preventDefault(); e.stopPropagation();
            if (e.key === "Escape") { setRecord(undefined); return; }
            if (["Control", "Meta", "Alt", "Shift"].includes(e.key)) return;
            const next = shortcutValue(e.nativeEvent, mac);
            if (!next) { setError(`Use ${mac ? "Command" : "Ctrl"} with a letter or number.`); return; }
            const conflict = shortcutConflict(next, key, values, order);
            if (conflict) { setError(`Already used by ${conflict}.`); return; }
            change({ [key]: next }); setRecord(undefined);
          }}>{record === key ? "Listening…" : <Keys value={values[key]} />}</button>
      </div>
    </Row>)}</Group>}
    {!!fixed.length && <Group title="Native shortcuts">{fixed.map(([name, value]) => <Row key={name} title={name}><Keys value={value} /></Row>)}</Group>}
  </>;
}
