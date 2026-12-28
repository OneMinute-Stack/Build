import { useEffect, type RefObject } from "react";
import { monaco } from "../services/monaco";

export function useEditorFormatting(editor: RefObject<monaco.editor.IStandaloneCodeEditor | null>, workspace: string, notify: (message: string) => void) {
  useEffect(() => {
    const instance = editor.current;
    if (!instance) return;
    let disposed = false;
    let running = false;
    let view: {
      scrollTop: number; scrollLeft: number;
      selections: monaco.Selection[];
      selectedText: string[];
      token: monaco.CancellationToken;
    } | undefined;
    const currentView = () => view;
    const provider = monaco.languages.registerDocumentFormattingEditProvider({ scheme: "workspace" }, {
      displayName: "OMB dprint",
      async provideDocumentFormattingEdits(model, _options, token) {
        const version = model.getVersionId();
        const content = model.getValue();
        try {
          const { formatDocument } = await import("../services/formatting");
          if (disposed || token.isCancellationRequested) return [];
          const formatted = await formatDocument(workspace, model.uri.path.slice(1), content);
          if (disposed || token.isCancellationRequested || model.isDisposed() || model.getVersionId() !== version || instance.getModel() !== model || instance.getOption(monaco.editor.EditorOption.readOnly)) return [];
          if (formatted === content) return [];
          const selections = instance.getSelections() ?? [];
          view = {
            scrollTop: instance.getScrollTop(), scrollLeft: instance.getScrollLeft(), selections, token,
            selectedText: selections.map(selection => model.getValueInRange(selection)),
          };
          // Monaco reduces this to minimal edits and maps all selections through them.
          return [{ range: model.getFullModelRange(), text: formatted }];
        } catch (error) {
          if (!disposed && !token.isCancellationRequested) notify(String(error));
          return [];
        }
      },
    });
    const nativeFormat = instance.getAction("editor.action.formatDocument");
    async function format() {
      if (running || disposed || !instance || instance.getOption(monaco.editor.EditorOption.readOnly)) return;
      const model = instance.getModel();
      if (!model) return;
      running = true;
      view = undefined;
      try { await nativeFormat?.run(); }
      catch (error) { if (!disposed) notify(String(error)); }
      finally {
        const savedView = currentView();
        if (!disposed && instance.getModel() === model && savedView && !savedView.token.isCancellationRequested) {
          const selections = (instance.getSelections() ?? []).map((selection, index) => {
            const original = savedView.selectedText[index];
            if (!original) return selection;
            const selected = model.getValueInRange(selection);
            const start = selected.indexOf(original);
            // Insertions at a selection edge should not expand an otherwise unchanged selection.
            if (start < 0 || selected.slice(0, start).trim() || selected.slice(start + original.length).trim()) return selection;
            const offset = model.getOffsetAt(selection.getStartPosition()) + start;
            const range = monaco.Range.fromPositions(model.getPositionAt(offset), model.getPositionAt(offset + original.length));
            return monaco.Selection.fromRange(range, savedView.selections[index].getDirection());
          });
          instance.setSelections(selections);
          instance.setScrollPosition(savedView, monaco.editor.ScrollType.Immediate);
        }
        view = undefined;
        running = false;
      }
    }
    // Keep Monaco's context-menu entry and edit/undo pipeline, wrapping only view restoration.
    const command = monaco.editor.registerCommand("editor.action.formatDocument", format);
    const action = instance.addAction({
      id: "editor.action.formatDocument",
      label: "Format Document",
      precondition: "editorTextFocus && !editorReadonly",
      keybindings: [monaco.KeyMod.Alt | monaco.KeyMod.Shift | monaco.KeyCode.KeyF],
      run: format,
    });
    return () => { disposed = true; action.dispose(); command.dispose(); provider.dispose(); };
  }, [editor, workspace, notify]);
}
