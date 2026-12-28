import { MessageSquarePlus } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { monaco } from "../../services/monaco";

const mac = /Mac|iPhone|iPad/.test(navigator.platform);

export default function EditorChatButton({ editor, onAdd }: {
  editor: RefObject<monaco.editor.IStandaloneCodeEditor | null>;
  onAdd: () => void;
}) {
  const [host] = useState(() => document.createElement("div"));
  useEffect(() => {
    const instance = editor.current;
    if (!instance) return;
    const { ABOVE, BELOW } = monaco.editor.ContentWidgetPositionPreference;
    const widget: monaco.editor.IContentWidget = {
      getId: () => "build.selectionChatButton",
      getDomNode: () => host,
      suppressMouseDown: true,
      getPosition() {
        const selection = instance.getSelection();
        if (!selection || selection.isEmpty() || !instance.hasTextFocus()) return null;
        const position = selection.getPosition();
        const backwards = position.equals(selection.getStartPosition());
        return { position, preference: backwards ? [ABOVE, BELOW] : [BELOW, ABOVE] };
      },
    };
    instance.addContentWidget(widget);
    const update = () => instance.layoutContentWidget(widget);
    const listeners = [
      instance.onDidChangeCursorSelection(update),
      instance.onDidFocusEditorText(update),
      instance.onDidBlurEditorText(update),
    ];
    return () => {
      listeners.forEach(listener => listener.dispose());
      instance.removeContentWidget(widget);
    };
  }, [editor, host]);

  return createPortal(
    <button type="button" className="editor-add-to-chat" aria-label="Add to chat"
      aria-keyshortcuts={mac ? "Meta+J" : "Control+J"} onMouseDown={event => event.preventDefault()} onClick={onAdd}>
      <MessageSquarePlus size={14} aria-hidden="true" />
      Add to chat
      <kbd aria-hidden="true">{mac ? "⌘J" : "Ctrl+J"}</kbd>
    </button>, host,
  );
}
