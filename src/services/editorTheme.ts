import type { editor, languages } from "monaco-editor/editor/editor.api.js";
import { codeColorKeys, codeColors, type CodeColor, type ColorOverrides } from "./settings/codeColors.ts";

const darkEditorColors = {
  "editor.background": "#0d0d0c",
  "editorCursor.foreground": codeColors.text.dark,
  "editor.lineHighlightBackground": "#050A10",
  "editor.lineHighlightBorder": "#00000000",
  "editor.selectionBackground": "#283749",
  "editor.inactiveSelectionBackground": "#202832",
  "editorLineNumber.foreground": "#52596B",
  "editorLineNumber.activeForeground": "#ADB1C2",
  "editorIndentGuide.background1": "#24262B",
  "editorIndentGuide.activeBackground1": "#454955",
  "editorBracketMatch.background": "#00000000",
  "editorBracketMatch.border": "#353944",
  "scrollbarSlider.background": "#55555566",
  "scrollbarSlider.hoverBackground": "#66666688",
  "scrollbarSlider.activeBackground": "#77777799",
};

export function editorTheme(light: boolean, overrides: ColorOverrides): editor.IStandaloneThemeData {
  const mode = light ? "light" : "dark";
  const color = (key: CodeColor) => overrides[key] ?? codeColors[key][mode];
  const rules = codeColorKeys.flatMap(key =>
    codeColors[key].tokens.map(token => ({ token, foreground: color(key).slice(1) }))
  );
  // Some built-in rules are more specific than their parent token.
  if (!light || overrides.string) rules.push({ token: "string.value.json", foreground: color("string").slice(1) });
  if (overrides.number) rules.push({ token: "number.hex", foreground: overrides.number.slice(1) });
  return {
    base: light ? "vs" : "vs-dark",
    inherit: true,
    rules,
    colors: {
      ...(light ? {} : darkEditorColors),
      "editor.foreground": color("text"),
      "editorBracketHighlight.foreground1": color("bracket1"),
      "editorBracketHighlight.foreground2": color("bracket2"),
      "editorBracketHighlight.foreground3": color("bracket3"),
      "editorBracketHighlight.foreground4": color("bracket1"),
      "editorBracketHighlight.foreground5": color("bracket2"),
      "editorBracketHighlight.foreground6": color("bracket3"),
    },
  };
}

// Extend Monaco's grammar so function calls and JSX receive distinct theme colors.
export function withEditorTokens(language: languages.IMonarchLanguage): languages.IMonarchLanguage {
  return {
    ...language,
    tokenizer: {
      ...language.tokenizer,
      common: [
        [/\bfunction\b/, "keyword.function"],
        [/\b(?:null|undefined|true|false)\b/, "keyword.literal"],
        [/\b(?:any|bigint|boolean|never|number|object|string|symbol|unknown|void)\b/, { cases: { "@keywords": "type", "@default": "identifier" } }],
        [/[a-zA-Z_$][\w$]*(?=\s*(?:<[^<>\n]+>)?\s*\()/, { cases: { "@keywords": "keyword", "@default": "function" } }],
        // Consume the opening angle of a generic before JSX can treat <T> as a tag.
        [/([A-Z][\w$]*)(<)(?=[\w$])/, ["type.identifier", "delimiter.angle"]],
        [/(<\/?)([a-zA-Z][\w.-]*)(?=\s*(?:\/?>(?!\s*\()|[\w$:-]+\s*=|\{))/, ["delimiter.html", { token: "tag", next: "@jsxTag" }]],
        [/\.\.\.|[=+\-*%!&|?:~^]+/, "operator"],
        ...language.tokenizer.common,
      ],
      jsxText: [
        [/(<\/)([a-zA-Z][\w.-]*)(\s*>)/, ["delimiter.html", "tag", { token: "delimiter.html", next: "@pop" }]],
        [/(<)([a-zA-Z][\w.-]*)/, ["delimiter.html", { token: "tag", next: "@jsxTag" }]],
        [/\{/, "delimiter.bracket", "@bracketCounting"],
        [/[^<{]+/, ""],
      ],
      jsxTag: [
        [/\s+/, ""],
        [/\/\>/, "delimiter.html", "@pop"],
        [/\>/, { token: "delimiter.html", switchTo: "@jsxText" }],
        [/\{/, "delimiter.bracket", "@bracketCounting"],
        [/[\w$:-]+/, "attribute.name"],
        [/=/, "operator"],
        [/"[^"]*"|'[^']*'/, "attribute.value"],
        [/"/, "string", "@string_double"],
        [/'/, "string", "@string_single"],
      ],
    },
  };
}
