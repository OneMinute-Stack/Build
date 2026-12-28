// Keep the picker, preview and Monaco rules on the same palette. Light defaults
// follow Monaco's built-in VS theme. Only user overrides are saved.
export const codeColors = {
  text: { label: "Identifiers", dark: "#adb1c2", light: "#000000", tokens: ["", "identifier"] },
  keyword: { label: "Keywords", dark: "#9185be", light: "#0000ff", tokens: ["keyword"] },
  functionKeyword: { label: "Function keyword", dark: "#d2eb0c", light: "#0000ff", tokens: ["keyword.function"] },
  function: { label: "Functions", dark: "#ff8426", light: "#000000", tokens: ["function"] },
  type: { label: "Types", dark: "#51c7fa", light: "#008080", tokens: ["type", "type.identifier"] },
  string: { label: "Strings", dark: "#d2eb0c", light: "#a31515", tokens: ["string"] },
  number: { label: "Numbers", dark: "#d9e500", light: "#098658", tokens: ["number"] },
  literal: { label: "Booleans and null", dark: "#e8ba4b", light: "#0000ff", tokens: ["keyword.literal"] },
  operator: { label: "Operators", dark: "#ff7300", light: "#000000", tokens: ["operator"] },
  delimiter: { label: "Punctuation", dark: "#aaaab0", light: "#000000", tokens: ["delimiter"] },
  comment: { label: "Comments", dark: "#626878", light: "#008000", tokens: ["comment"] },
  regexp: { label: "Regular expressions", dark: "#e8ba4b", light: "#800000", tokens: ["regexp"] },
  tag: { label: "Tags", dark: "#35bbdd", light: "#800000", tokens: ["tag"] },
  tagBracket: { label: "Tag brackets", dark: "#28798d", light: "#383838", tokens: ["delimiter.html"] },
  attribute: { label: "Attributes", dark: "#ffaa00", light: "#ff0000", tokens: ["attribute.name"] },
  value: { label: "Attribute values", dark: "#b5cc00", light: "#0451a5", tokens: ["attribute.value"] },
  jsonKey: { label: "JSON keys", dark: "#ffaa00", light: "#a31515", tokens: ["string.key.json"] },
  bracket1: { label: "Brackets 1", dark: "#ffe500", light: "#0431fa", tokens: [] },
  bracket2: { label: "Brackets 2", dark: "#da70d6", light: "#319331", tokens: ["delimiter.bracket"] },
  bracket3: { label: "Brackets 3", dark: "#00afff", light: "#7b3814", tokens: [] },
};
export type CodeColor = keyof typeof codeColors;
export type ColorOverrides = Partial<Record<CodeColor, string>>;
export type CodePalettes = Record<"light" | "dark", ColorOverrides>;
export const codeColorKeys = Object.keys(codeColors) as CodeColor[];

export function parseCodeColors(raw: unknown): CodePalettes {
  const palettes: CodePalettes = { dark: {}, light: {} };
  if (!raw || typeof raw !== "object") return palettes;
  for (const mode of ["dark", "light"] as const) {
    const colors = (raw as Partial<CodePalettes>)[mode];
    if (!colors || typeof colors !== "object") continue;
    for (const key of codeColorKeys) {
      const value = colors[key];
      if (typeof value === "string" && /^#[\da-f]{6}$/i.test(value) && value.toLowerCase() !== codeColors[key][mode]) {
        palettes[mode][key] = value.toLowerCase();
      }
    }
  }
  return palettes;
}
