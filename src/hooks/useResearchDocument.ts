// @refresh reset
// Rebuild the document schema and node views when editor extensions change during live development updates.
import { useEffect, useRef, useState } from "react";
import { useEditor, type JSONContent } from "@tiptap/react";
import { useDocumentTextDrag } from "./useDocumentTextDrag";
import { useDocumentTableSelection } from "./useDocumentTableSelection";
import { undo, redo } from "@tiptap/pm/history";
import { AllSelection } from "@tiptap/pm/state";
import { DocumentImage, placeTextAfterImage } from "../services/documentImage";
import { clipboardImages, readAttachmentImage } from "../services/attachmentImages";
import { DocumentCard } from "../services/documentCard";
import StarterKit from "@tiptap/starter-kit";
import { DocumentTableView } from "../services/documentTable";
import { CellSelection, deleteRow } from "@tiptap/pm/tables";
import { TableKit } from "@tiptap/extension-table";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import TextAlign from "@tiptap/extension-text-align";
import { Color, FontSize, LineHeight, TextStyle } from "@tiptap/extension-text-style";

const DocumentTextStyle = TextStyle.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      opacity: {
        default: null,
        parseHTML: element => element.style.opacity === "" ? null : Number(element.style.opacity),
        renderHTML: attributes => typeof attributes.opacity === "number" && attributes.opacity >= 0 && attributes.opacity <= 1 ? { style: `opacity: ${attributes.opacity}` } : {},
      },
      fontWeight: {
        default: null,
        parseHTML: element => /^[1-9]00$/.test(element.style.fontWeight) ? element.style.fontWeight : null,
        renderHTML: attributes => /^[1-9]00$/.test(attributes.fontWeight) ? { style: `font-weight: ${attributes.fontWeight}` } : {},
      },
    };
  },
});


const DocumentStarterKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map(extension => extension.name === "codeBlock"
      ? extension.extend({ marks: "_" })
      : extension);
  },
});

export const researchDocumentExtensions = [DocumentCard, DocumentStarterKit.configure({ link: { openOnClick: false } }), DocumentTextStyle, Color, FontSize, LineHeight.configure({ types: ["paragraph", "heading", "codeBlock", "normalCard"] }), TextAlign.configure({ types: ["paragraph", "heading", "codeBlock", "normalCard"] }), TableKit.configure({ table: { allowTableNodeSelection: true, View: DocumentTableView } }), TaskList, TaskItem.configure({ nested: true }), DocumentImage.configure({ allowBase64: true, resize: { enabled: true, directions: ["top-left", "top-right", "bottom-left", "bottom-right"], minWidth: 48, minHeight: 32, alwaysPreserveAspectRatio: true } })];
export function useResearchDocument(content: JSONContent | undefined, onChange: (content: JSONContent) => void) {
  const change = useRef(onChange); change.current = onChange;
  const draft = useRef(content ?? { type: "doc", content: [{ type: "paragraph" }] });
  const [error, setError] = useState("");
  const editor = useEditor({
    extensions: researchDocumentExtensions,
    content: draft.current,
    editorProps: {
      attributes: { "aria-label": "Research document", role: "textbox", "aria-multiline": "true" },
      handlePaste: (_view, event) => {
        const data = event.clipboardData;
        if (!data || data.getData("text/plain").trim()) return false;
        const files = clipboardImages(data);
        if (!files.length) return false;
        void insertImages(files);
        return true;
      },
      handleDOMEvents: {
        beforeinput: (view, event) => {
          const type = (event as InputEvent).inputType;
          if (type !== "historyUndo" && type !== "historyRedo") return false;
          // Native WebView editing actions must use the same history as toolbar edits.
          event.preventDefault();
          event.stopPropagation();
          (type === "historyUndo" ? undo : redo)(view.state, view.dispatch, view);
          return true;
        },
      },
      handleKeyDown: (view, event) => {
        if ((event.key === "Delete" || event.key === "Backspace") && view.state.selection instanceof CellSelection && view.state.selection.isRowSelection()) {
          event.preventDefault();
          event.stopPropagation();
          return deleteRow(view.state, view.dispatch);
        }
        const mac = /Mac|iPhone|iPad/.test(navigator.platform);
        const modifier = mac ? event.metaKey : event.ctrlKey;
        if (!modifier || event.altKey || event.isComposing) return false;
        const key = event.key.toLowerCase();
        if (key === "z" || (!mac && key === "y" && !event.shiftKey)) {
          event.preventDefault();
          event.stopPropagation();
          (event.shiftKey || key === "y" ? redo : undo)(view.state, view.dispatch, view);
          return true;
        }
        if (event.shiftKey || key !== "a") return false;
        // Select the entire document even when the cursor is inside a table cell.
        view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
        return true;
      },
    },
    onUpdate: ({ editor }) => {
      draft.current = editor.getJSON();
      change.current(draft.current);
    },
  }, [researchDocumentExtensions]);
  useEffect(() => {
    if (!editor || editor.isDestroyed || !content || content === draft.current) return;
    draft.current = content;
    editor.commands.setContent(content, { emitUpdate: false });
  }, [content, editor]);
  useDocumentTableSelection(editor);
  useDocumentTextDrag(editor);
  async function insertImages(files: File[]) {
    if (!editor || editor.isDestroyed) return;
    setError("");
    for (const file of files) {
      try {
        const { url, name } = await readAttachmentImage(file);
        if (editor.isDestroyed) return;
        editor.chain().focus().insertContent({ type: "image", attrs: { src: url, alt: name, layout: "left" } }).command(({ tr }) => placeTextAfterImage(tr)).run();
      } catch (cause) { setError(String(cause)); }
    }
  }
  return { editor, error, insertImage: (file: File) => insertImages([file]) };
}
