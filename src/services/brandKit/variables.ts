export type Theme = "dark" | "light";
export type VariableValues = { background: string; fontFamily: string };
export type BrandVariable = { id: string; name: string; themes: Partial<Record<Theme, VariableValues>> };
export function validateVariable(variable: BrandVariable, existing: BrandVariable[]) {
  if (!variable.name.trim() || variable.name.length > 120) throw new Error("Enter a name between 1 and 120 characters.");
  if (existing.some(item => item.id !== variable.id && item.name.toLowerCase() === variable.name.trim().toLowerCase())) throw new Error("A variable with this name already exists.");
  const values = Object.values(variable.themes);
  if (!values.length) throw new Error("Select at least one theme.");
  for (const value of values) {
    if (value.background && !/^#([\da-f]{3}|[\da-f]{6})$/i.test(value.background)) throw new Error("Use a three- or six-digit hex background color, such as #fff or #171717.");
    if (value.fontFamily.length > 200) throw new Error("Font family must be 200 characters or fewer.");
    if (!value.background && !value.fontFamily.trim()) throw new Error("Add a background or font family for each selected theme.");
  }
}
