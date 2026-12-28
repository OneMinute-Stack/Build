import { useEffect } from "react";
import type { Editor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";

// Keep cell selection inside tables, but let a drag continue into the document.
export function useDocumentTableSelection(editor: Editor | null) {
  useEffect(() => {
    if (!editor) return;
    let detach = () => {};
    const attach = () => {
      detach();
      if (editor.isDestroyed) return;
      const view = editor.view;
      const dom = view.dom;
      let stop = () => {};
      const start = (event: MouseEvent) => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const startTable = (event.target as Element).closest("table");
        const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (!hit) return;
        // Also support dragging from surrounding paragraphs across the whole table.
        const table = startTable ?? Array.from(view.dom.querySelectorAll("table")).sort((a, b) => {
          const distance = (element: Element) => {
            const bounds = element.getBoundingClientRect();
            return Math.min(Math.abs(event.clientY - bounds.top), Math.abs(event.clientY - bounds.bottom));
          };
          return distance(a) - distance(b);
        })[0];
        if (!table || !view.dom.contains(table)) return;
        const cell = table.querySelector("td, th");
        if (!cell) return;
        const position = view.state.doc.resolve(view.posAtDOM(cell, 0));
        let depth = position.depth;
        while (depth > 0 && position.node(depth).type.name !== "table") depth--;
        if (!depth) return;
        const from = position.before(depth), to = position.after(depth);
        const initialX = event.clientX, initialY = event.clientY;
        stop();
        const move = (moveEvent: MouseEvent) => {
          if (editor.isDestroyed || !table.isConnected || !(moveEvent.buttons & 1)) { stop(); return; }
          if (Math.hypot(moveEvent.clientX - initialX, moveEvent.clientY - initialY) < 4) return;
          const bounds = table.getBoundingClientRect();
          const before = moveEvent.clientY < bounds.top;
          const after = moveEvent.clientY > bounds.bottom;
          if (!before && !after) return;
          if (!startTable && !((initialY > bounds.bottom && before) || (initialY < bounds.top && after))) return;
          const target = view.posAtCoords({ left: moveEvent.clientX, top: moveEvent.clientY });
          const head = before ? Math.min(target?.pos ?? from, from) : Math.max(target?.pos ?? to, to);
          // Include the table boundary, not just the first/last cell's text.
          const anchor = startTable ? (before ? to : from) : hit.pos;
          view.dispatch(view.state.tr.setSelection(new TextSelection(
            view.state.doc.resolve(anchor), view.state.doc.resolve(head),
          )));
        };
        stop = () => {
          window.removeEventListener("mousemove", move);
          window.removeEventListener("mouseup", stop);
          window.removeEventListener("blur", stop);
        };
        // Run after the table plugin's document-level mouse handler.
        window.addEventListener("mousemove", move);
        window.addEventListener("mouseup", stop);
        window.addEventListener("blur", stop);
      };
      dom.addEventListener("mousedown", start);
      detach = () => { stop(); dom.removeEventListener("mousedown", start); };
    };
    const unmount = () => detach();
    editor.on("mount", attach);
    editor.on("unmount", unmount);
    attach();
    return () => {
      editor.off("mount", attach);
      editor.off("unmount", unmount);
      detach();
    };
  }, [editor]);
}
