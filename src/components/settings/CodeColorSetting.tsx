import { useContext, useId, useRef, useState } from "react";
import { useLightTheme } from "../../hooks/useWorkspaceAppearance";
import { codeColorKeys, codeColors, type CodeColor, type ColorOverrides } from "../../services/settings/codeColors";
import ColorPalette from "./ColorPalette";
import { editorTypography } from "../../services/monaco";
import { Row, SettingsContext } from "./Controls";

export default function CodeColorSetting() {
  const { values, change } = useContext(SettingsContext);
  const saved = values.codeColors;
  const mode = useLightTheme() ? "light" : "dark";
  const [selected, select] = useState<CodeColor | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const id = useId();
  const overrides = saved[mode];
  const color = (key: CodeColor) => overrides[key] ?? codeColors[key][mode];
  const save = (colors: ColorOverrides) => change({ codeColors: { ...saved, [mode]: colors } });
  const token = (key: CodeColor, text: string) => <span style={{ color: color(key) }}>{text}</span>;

  function close() {
    select(null);
    trigger.current?.focus({ preventScroll: true });
  }

  return <Row title="Code colors" description={`Select a swatch to edit the ${mode} theme in files and Git diffs.`} stacked>
    <div className="pref-code" onKeyDown={event => {
      if (selected && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }}>
      <div className="pref-code-preview">
        <pre aria-label="Code color preview" style={{ color: color("text"), ...editorTypography(values) }}>
          {token("comment", "// Product label\n")}
          {token("keyword", "export ")}{token("functionKeyword", "function ")}{token("function", "Label")}{token("bracket1", "(")}name{token("operator", ": ")}{token("type", "string")}{token("bracket1", ") {\n")}
          {"  "}{token("keyword", "const ")}count{token("operator", " = ")}{token("number", "3")}{token("delimiter", ";\n")}
          {"  "}{token("keyword", "const ")}unit{token("operator", " = ")}{token("string", '"items"')}{token("delimiter", ";\n")}
          {"  "}{token("keyword", "if ")}{token("bracket2", "(")}{token("operator", "!")}name{token("bracket2", ") ")}{token("keyword", "return ")}{token("literal", "null")}{token("delimiter", ";\n")}
          {"  "}{token("keyword", "return ")}{token("tagBracket", "<")}{token("tag", "span ")}{token("attribute", "title")}{token("operator", "=")}{token("value", '"Sale"')}{token("tagBracket", ">\n")}
          {"    "}{token("bracket2", "{")}name{token("bracket2", "}")} {token("bracket2", "{")}count{token("delimiter", ".")}{token("function", "toString")}{token("bracket3", "()")}{token("bracket2", "}")} {token("bracket2", "{")}unit{token("bracket2", "}\n")}
          {"  "}{token("tagBracket", "</")}{token("tag", "span")}{token("tagBracket", ">")}{token("delimiter", ";\n")}
          {token("bracket1", "}")}
          {selected === "jsonKey" && <>{"\n\n"}{token("bracket1", "{ ")}{token("jsonKey", '"count"')}{token("delimiter", ": ")}{token("number", "3")}{token("bracket1", " }")}</>}
          {selected === "regexp" && <>{"\n\n"}{token("keyword", "const ")}pattern{token("operator", " = ")}{token("regexp", "/sale/i")}{token("delimiter", ";")}</>}
        </pre>
        {selected && <ColorPalette key={mode + selected} id={id} showLabel label={codeColors[selected].label} value={color(selected)}
          onChange={hex => save({ ...overrides, [selected]: hex })} onClose={close} />}
      </div>
      <div className="pref-code-swatches" role="group" aria-label="Syntax colors">
        {codeColorKeys.map(key => <button type="button" key={key} className="pref-action" title={color(key).toUpperCase()}
          aria-expanded={selected === key} aria-controls={selected === key ? id : undefined}
          onClick={event => {
            trigger.current = event.currentTarget;
            select(selected === key ? null : key);
          }}>
          <span style={{ backgroundColor: color(key) }} />{codeColors[key].label}
        </button>)}
      </div>
      {Object.keys(overrides).length > 0 && <button type="button" className="pref-action" onClick={() => {
        select(null);
        save({});
      }}>Reset code colors</button>}
    </div>
  </Row>;
}
