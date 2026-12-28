import { useState } from "react";
import BrandColorPicker from "./BrandColorPicker";
import { Plus, Pencil } from "lucide-react";
import { useBrandVariables } from "../../hooks/useBrandVariables";
import { useModalDialog } from "../../hooks/useModalDialog";
import { validateVariable, type BrandVariable, type Theme, type VariableValues } from "../../services/brandKit/variables";
const emptyValues = (): VariableValues => ({ background: "", fontFamily: "" });
function VariableDialog({ variable, error, onSave, onClose }: { variable: BrandVariable; error: string; onSave: (variable: BrandVariable) => void; onClose: () => void }) {
  const ref = useModalDialog();
  const [name, setName] = useState(variable.name);
  const [mode, setMode] = useState<Theme | "both">(variable.themes.dark && variable.themes.light ? "both" : variable.themes.light ? "light" : "dark");
  const [values, setValues] = useState({ dark: variable.themes.dark ?? emptyValues(), light: variable.themes.light ?? emptyValues() });
  const themes: Theme[] = mode === "both" ? ["dark", "light"] : [mode];
  const draft: BrandVariable = { id: variable.id, name, themes: Object.fromEntries(themes.map(theme => [theme, { background: values[theme].background.trim(), fontFamily: values[theme].fontFamily.trim() }])) };
  let canSave = true;
  try { validateVariable(draft, []); } catch { canSave = false; }
  return <dialog ref={ref} className="unsaved-dialog brand-variable-dialog" onCancel={onClose}><form onSubmit={event => { event.preventDefault(); if (canSave) onSave(draft); }}>
    <h2>{variable.name ? "Edit variable" : "New variable"}</h2>
    <label>Name<input required maxLength={120} value={name} placeholder="card" onChange={event => setName(event.target.value)} /></label>
    <label>Theme<select value={mode} onChange={event => setMode(event.target.value as typeof mode)}><option value="dark">Dark only</option><option value="light">Light only</option><option value="both">Dark and light</option></select></label>
    <p className="design-muted">Combine reusable properties under one name. Add a background, a font family, or both.</p>
    <div className="brand-variable-theme-fields">{themes.map(theme => <fieldset key={theme}><legend>{theme === "dark" ? "Dark" : "Light"}</legend>
      <div className="brand-variable-background"><span>Background</span><BrandColorPicker label={`${theme} background`} value={values[theme].background} onChange={background => setValues(current => ({...current, [theme]: {...current[theme], background}}))} /></div>
      <label>Font family<input aria-label={`${theme} font family`} maxLength={200} placeholder="Inter, sans-serif" value={values[theme].fontFamily} onChange={event => setValues(current => ({...current, [theme]: {...current[theme], fontFamily: event.target.value}}))} /></label>
    </fieldset>)}</div>
    {error && <p role="alert">{error}</p>}
    <div className="unsaved-actions"><button type="button" onClick={onClose}>Cancel</button><button type="submit" className="primary" disabled={!canSave}>Save variable</button></div>
  </form></dialog>;
}
export default function BrandVariables({ workspace }: { workspace: string }) {
  const store = useBrandVariables(workspace);
  const [editing, setEditing] = useState<BrandVariable | null>(null);
  return <div className="brand-variables"><header><div><h2>Variables</h2><p className="design-muted">Named shortcuts for your brand’s styles.</p></div><button disabled={store.unavailable} onClick={() => { store.clearError(); setEditing({id: crypto.randomUUID(), name: "", themes: {dark: emptyValues()}}); }}><Plus size={16} />New variable</button></header>
    {!editing && store.error && <p role="alert">{store.error}</p>}
    {!store.variables.length ? <div className="brand-kit-empty"><h2>No variables yet</h2><p>Create a variable such as “card” with a background and font family.</p></div> : <div className="brand-variable-table"><table><thead><tr><th>Name</th><th>Theme</th><th>Properties</th><th><span className="design-muted">Actions</span></th></tr></thead><tbody>{store.variables.map(variable => <tr key={variable.id}><th scope="row">{variable.name}</th><td>{variable.themes.dark && variable.themes.light ? "Dark & light" : variable.themes.dark ? "Dark" : "Light"}</td><td>{Object.entries(variable.themes).map(([theme, value]) => <div className="brand-variable-values" key={theme}>{Object.keys(variable.themes).length > 1 && <span>{theme === "dark" ? "Dark" : "Light"}</span>}{value.background && <span><i style={{ background: value.background }} />{value.background}</span>}{value.fontFamily && <span>{value.fontFamily}</span>}</div>)}</td><td><button aria-label={`Edit ${variable.name}`} onClick={() => { store.clearError(); setEditing(variable);}}><Pencil size={16} /></button></td></tr>)}</tbody></table></div>}
    {editing && <VariableDialog variable={editing} error={store.error} onClose={() => {setEditing(null); store.clearError();}} onSave={variable => { if (store.save(variable)) setEditing(null); }} />}
  </div>;
}
