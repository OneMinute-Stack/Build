import { appStorage } from "../services/appStorage.ts";
import { useState } from "react";
import { validateVariable, type BrandVariable } from "../services/brandKit/variables";
export function useBrandVariables(workspace: string) {
  const key = `oms.brand-kit.variables:${workspace}`;
  const [initial] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? '{"version":1,"variables":[]}');
      if (stored.version !== 1 || !Array.isArray(stored.variables)) throw new Error();
      const checked: BrandVariable[] = [];
      for (const item of stored.variables) {
        if (typeof item.id !== "string" || checked.some(value => value.id === item.id) || !item.themes || Object.keys(item.themes).some(theme => !["dark", "light"].includes(theme))) throw new Error();
        validateVariable(item, checked); checked.push(item);
      }
      return { variables: checked, error: "" };
    } catch { return { variables: [], error: "Could not read saved variables. Existing data has been preserved." }; }
  });
  const [variables, setVariables] = useState<BrandVariable[]>(initial.variables);
  const [error, setError] = useState(initial.error);
  function save(variable: BrandVariable) {
    try {
      if (initial.error) throw new Error(initial.error);
      validateVariable(variable, variables);
      const normalized = { ...variable, name: variable.name.trim() };
      const next = variables.some(item => item.id === variable.id) ? variables.map(item => item.id === variable.id ? normalized : item) : [...variables, normalized];
      appStorage.setItem(key, JSON.stringify({version: 1, variables: next}));
      setVariables(next); setError(""); return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); return false; }
  }
  return { variables, error, save, clearError: () => setError(initial.error), unavailable: !!initial.error };
}
