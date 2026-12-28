import { useEffect } from "react";
import type { Editor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import { closeHistory } from "@tiptap/pm/history";
import { dropPoint } from "@tiptap/pm/transform";

// WebViews do not consistently start native drags from a text selection.
export function useDocumentTextDrag(editor: Editor | null) {
  useEffect(() => {
    if (!editor) return;
    let detach = () => {};
    const attach = () => {
      detach();
      if (editor.isDestroyed) return;
      const view = editor.view;
      let cancel = () => {};
      const start = (event: MouseEvent) => {
        const selection = view.state.selection;
        if (event.button !== 0 || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || !(selection instanceof TextSelection) || selection.empty) return;
        const native = window.getSelection();
        if (!native?.rangeCount) return;
        const inside = Array.from(native.getRangeAt(0).getClientRects()).some(rect => event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom);
        if (!inside) return;
        cancel();
        event.preventDefault();
        event.stopImmediatePropagation();
        const original = view.state.doc;
        const slice = selection.content();
        const x = event.clientX, y = event.clientY;
        let dragging = false;
        let target: number | null = null;
        const marker = document.createElement("span");
        marker.className = "document-text-drop-marker";
        marker.contentEditable = "false";
        const move = (next: MouseEvent) => {
          if (editor.isDestroyed || view.state.doc !== original) { cancel(); return; }
          if (!dragging && Math.hypot(next.clientX - x, next.clientY - y) < 5) return;
          dragging = true;
          const bounds = view.dom.getBoundingClientRect();
          const hit = next.clientX >= bounds.left && next.clientX <= bounds.right && next.clientY >= bounds.top && next.clientY <= bounds.bottom
            ? view.posAtCoords({ left: next.clientX, top: next.clientY }) : null;
          target = hit && (hit.pos < selection.from || hit.pos > selection.to) ? dropPoint(original, hit.pos, slice) : null;
          marker.remove();
          if (target !== null) {
            const caret = view.coordsAtPos(target);
            Object.assign(marker.style, { left: `${caret.left}px`, top: `${caret.top}px`, height: `${caret.bottom - caret.top}px` });
            view.dom.parentElement?.appendChild(marker);
          }
          next.preventDefault();
        };
        const end = (next: MouseEvent) => {
          const destination = target;
          cancel();
          if (editor.isDestroyed || view.state.doc !== original) return;
          if (dragging && destination !== null) {
            const tr = closeHistory(view.state.tr).deleteRange(selection.from, selection.to);
            const insertion = tr.mapping.map(destination);
            tr.replaceRange(insertion, insertion, slice);
            tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(insertion + slice.size, tr.doc.content.size))));
            view.dispatch(tr.scrollIntoView());
            view.focus();
          } else if (!dragging) {
            const hit = view.posAtCoords({ left: next.clientX, top: next.clientY });
            if (hit) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(hit.pos))));
          }
        };
        const escape = (key: KeyboardEvent) => { if (key.key === "Escape") { key.preventDefault(); cancel(); } };
        cancel = () => {
          marker.remove();
          window.removeEventListener("mousemove", move, true);
          window.removeEventListener("mouseup", end, true);
          window.removeEventListener("keydown", escape, true);
          window.removeEventListener("blur", cancel);
        };
        window.addEventListener("mousemove", move, true);
        window.addEventListener("mouseup", end, true);
        window.addEventListener("keydown", escape, true);
        window.addEventListener("blur", cancel);
      };
      view.dom.addEventListener("mousedown", start, true);
      detach = () => { cancel(); view.dom.removeEventListener("mousedown", start, true); };
    };
    const unmount = () => detach();
    editor.on("mount", attach);
    editor.on("unmount", unmount);
    attach();
    return () => { editor.off("mount", attach); editor.off("unmount", unmount); detach(); };
  }, [editor]);
}
