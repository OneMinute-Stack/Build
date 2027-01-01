import { useEffect, useRef, useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import { useModalDialog } from "../../hooks/useModalDialog";
import { usePreference } from "../../hooks/usePreferences";
import { commandPaletteShortcut, profileShortcut, displayKeys, closeTabShortcut } from "../../services/settings/shortcuts";
import { workspaceTools, type SidebarTool } from "../../services/workspaceTools";
import "./CommandPalette.css";

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
function keys(value: string) {
  return displayKeys(value, mac).map(key => mac && key === "Shift" ? "⇧" : key).join(mac && value.startsWith("Mod") ? "" : "+");
}

export function CommandSearch({ project, disabled, onOpen }: { project: string; disabled: boolean; onOpen: () => void }) {
  return <button className="command-search" disabled={disabled} onClick={onOpen} aria-haspopup="dialog"
    aria-label="Search commands" aria-keyshortcuts={mac ? "Meta+Shift+P" : "Control+Shift+P"}>
    <Search size={15} aria-hidden="true" />
    <span>{project}</span><kbd>{keys(commandPaletteShortcut)}</kbd>
  </button>;
}

type Controls = Record<"open" | "save" | "close" | "settings" | "profile" | "chat" | "codingAgent" | "search" | "toggleSidebar" | "toggleTerminal", () => void>
  & { goToPage: (index: number) => void };

export function CommandPalette({ assistant, controls, order, canSave, canClose, onClose }: {
  /** The AI of the open page, unless it is the Coding Agent. */
  assistant?: string;
  controls: Controls; order: readonly SidebarTool[]; canSave: boolean; canClose: boolean; onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const saveKey = usePreference("saveKey");
  const commands = [
    { label: "Open project", shortcut: "Mod+O", run: controls.open },
    { label: "Search codebase", shortcut: "Mod+Shift+F", run: controls.search },
    { label: `Toggle ${assistant ?? "Coding Agents"}`, shortcut: usePreference("chatKey"), run: controls.chat },
    ...(assistant ? [{ label: "Toggle Coding Agents", shortcut: undefined, run: controls.codingAgent }] : []),
    { label: "Toggle terminal", shortcut: "Ctrl+`", run: controls.toggleTerminal },
    { label: "Toggle sidebar", shortcut: "Mod+B", run: controls.toggleSidebar },
    { label: "Open Profile", shortcut: profileShortcut, run: controls.profile },
    { label: "Open Settings", shortcut: usePreference("settingsKey"), run: controls.settings },
    ...(canSave ? [{ label: "Save current document", shortcut: saveKey, run: controls.save }] : []),
    ...(canClose ? [{ label: "Close active tab", shortcut: closeTabShortcut, run: controls.close }] : []),
    ...order.map((tool, i) => ({ label: "Go to " + workspaceTools[tool].title, shortcut: "Mod+" + (i + 1), run: () => controls.goToPage(i) })),
  ];
  const terms = query.trim().toLowerCase().split(/\s+/);
  const results = commands.filter(({ label }) => terms.every(term => label.toLowerCase().includes(term)));
  const dialog = useModalDialog();
  const input = useRef<HTMLInputElement>(null);
  const [index, setIndex] = useState(0);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [index, query, dialog]);
  function choose(run: () => void) {
    dialog.current?.close();
    onClose();
    run();
  }

  return <dialog ref={dialog} className="command-palette" aria-label="Command palette" onCancel={onClose}
    onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="command-query">
      <ChevronRight size={18} aria-hidden="true" />
      <input ref={input} role="combobox" aria-label="Search commands" aria-expanded="true" aria-controls="command-options"
        aria-activedescendant={results[index] ? "command-" + index : undefined} placeholder="Search commands…" autoComplete="off"
        value={query} onChange={event => { setQuery(event.target.value); setIndex(0); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || !results.length) return;
          if (event.key === "Enter" && results[index]) { event.preventDefault(); choose(results[index].run); }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setIndex((index + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
          }
        }} />
      <kbd>Esc</kbd>
    </div>
    <div id="command-options" role="listbox" aria-label="Commands">
      {results.map(({ label, shortcut, run }, i) =>
        <div role="option" id={"command-" + i} key={label} aria-selected={index === i}
          onMouseMove={() => setIndex(i)} onMouseDown={event => event.preventDefault()} onClick={() => choose(run)}>
          {label}{shortcut && <kbd>{keys(shortcut)}</kbd>}
        </div>)}
      {!results.length && <div role="status">No matching commands</div>}
    </div>
  </dialog>;
}
