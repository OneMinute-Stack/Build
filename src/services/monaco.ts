import { defaults, type Preferences } from "./settings/preferences";
import { resolveCodeFontSize } from "./settings/typography";
import { withEditorTokens } from "./editorTheme";
import * as monaco from "monaco-editor/editor/editor.api.js";
import "monaco-editor/editor/browser/coreCommands.js";
import "monaco-editor/editor/contrib/find/browser/findController.js";
import "monaco-editor/editor/contrib/format/browser/formatActions.js";
import "monaco-editor/editor/contrib/clipboard/browser/clipboard.js";
import "monaco-editor/editor/contrib/linesOperations/browser/linesOperations.js";
import "monaco-editor/editor/contrib/wordOperations/browser/wordOperations.js";
import "monaco-editor/editor/contrib/multicursor/browser/multicursor.js";
import "monaco-editor/editor/contrib/folding/browser/folding.js";
import "monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching.js";
import "monaco-editor/editor/contrib/contextmenu/browser/contextmenu.js";
import "monaco-editor/editor/contrib/tokenization/browser/tokenization.js";
import "monaco-editor/editor/contrib/indentation/browser/indentation.js";
import "monaco-editor/basic-languages/monaco.contribution.js";
import { language as typescript } from "monaco-editor/languages/definitions/typescript/typescript.js";
import { language as javascript } from "monaco-editor/languages/definitions/javascript/javascript.js";
import "monaco-editor/editor/contrib/hover/browser/hoverContribution.js";
import "monaco-editor/editor/contrib/links/browser/links.js";
import "monaco-editor/editor/contrib/gotoSymbol/browser/goToCommands.js";
import "monaco-editor/editor/contrib/gotoSymbol/browser/link/goToDefinitionAtPosition.js";
import { typescriptDefaults, javascriptDefaults } from "monaco-editor/languages/features/typescript/register.js";
import TypeScriptWorker from "monaco-editor/language/typescript/ts.worker.js?worker";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
(self as typeof self & { MonacoEnvironment: monaco.Environment }).MonacoEnvironment = { getWorker: (_moduleId, label) => label === "typescript" || label === "javascript" ? new TypeScriptWorker() : new EditorWorker() };
// Register the built-in language worker before models request language features.
// Workspace-aware providers enable only hover and definition navigation.
for (const defaults of [typescriptDefaults, javascriptDefaults]) defaults.setModeConfiguration({});
// Replacing a lazy factory drops its active tokenizer until the next language
// activation. Register directly so open models also get tokens after a reload.
monaco.languages.setMonarchTokensProvider("typescript", withEditorTokens(typescript));
monaco.languages.setMonarchTokensProvider("javascript", withEditorTokens(javascript));
export { monaco };

export function editorTypography(settings: Pick<Preferences, "font" | "fontSize" | "codeFontSize" | "codeFontWeight">) {
  const { font } = settings;
  // Monaco appends its own platform fallback stack for custom families.
  return {
    fontFamily: font === defaults.font ? monaco.editor.EditorOptions.fontFamily.defaultValue : font,
    fontSize: resolveCodeFontSize(settings),
    fontWeight: String(settings.codeFontWeight),
  };
}

monaco.languages.register({ id: "json", extensions: [".json", ".jsonc"], aliases: ["JSON"] });
monaco.languages.setMonarchTokensProvider("json", {
  tokenizer: {
    root: [
      [/"([^"\\]|\\.)*"(?=\s*:)/, "string.key.json"],
      [/"([^"\\]|\\.)*"/, "string.value.json"],
      [/\b(true|false|null)\b/, "keyword"],
      [/-?\d+(\.\d+)?([eE][+-]?\d+)?/, "number"],
      [/[{}\[\]]/, "delimiter.bracket"],
      [/[,:]/, "delimiter"],
    ]
  },
});

// Route both keyboard and native Edit-menu selection through the active model.
// Find/replace boxes and other text inputs keep their normal select-all behavior.
function selectActiveFile(event: Event) {
  if (!document.activeElement?.matches(".monaco-editor .inputarea, .monaco-editor .native-edit-context")) return;
  const editor = monaco.editor.getEditors().find(instance => instance.hasTextFocus());
  const model = editor?.getModel();
  if (!editor || !model) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  editor.setSelection(model.getFullModelRange());
}
function selectAllKey(event: KeyboardEvent) {
  const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? event.metaKey : event.ctrlKey;
  if (modifier && !event.altKey && !event.shiftKey && !event.isComposing && event.key.toLowerCase() === "a") selectActiveFile(event);
}
document.addEventListener("oms-select-all", selectActiveFile);
window.addEventListener("keydown", selectAllKey, true);
if (import.meta.hot) import.meta.hot.dispose(() => {
  document.removeEventListener("oms-select-all", selectActiveFile);
  window.removeEventListener("keydown", selectAllKey, true);
});
