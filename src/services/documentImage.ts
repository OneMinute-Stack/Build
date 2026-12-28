import Image from "@tiptap/extension-image";
import { ResizableNodeView } from "@tiptap/react";
import { NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";

// Leave a text cursor after the image, rather than a node selection that typing replaces.
export function placeTextAfterImage(tr: Transaction) {
  if (tr.selection instanceof NodeSelection && tr.selection.node.type.name === "image") {
    const after = tr.selection.to;
    if (!tr.doc.nodeAt(after)?.isTextblock) tr.insert(after, tr.doc.type.schema.nodes.paragraph.create());
    tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1)));
  }
  return true;
}

export const DocumentImage = Image.extend({
  addNodeView() {
    const render = this.parent?.();
    if (!render) return null;
    return props => {
      const view = render(props);
      const dom = view.dom as HTMLElement;
      let currentNode = props.node;
      if (view instanceof ResizableNodeView) {
        const resize = view.onResize;
        view.onResize = (width, height) => {
          const wrapped = currentNode.attrs.layout === "left" || currentNode.attrs.layout === "right";
          const available = (dom.parentElement?.clientWidth ?? width) * (wrapped ? 0.45 : 1);
          const nextWidth = Math.min(width, available);
          const nextHeight = height * nextWidth / width;
          resize?.(nextWidth, nextHeight);
        };
        view.onCommit = (width, height) => {
          const pos = props.getPos();
          if (pos === undefined) return;
          props.editor.chain().setNodeSelection(pos).updateAttributes("image", {
            width, height, layoutWidth: null, layoutHeight: null,
          }).run();
        };
      }
      const selectImage = (event: MouseEvent) => {
        if (!(event.target instanceof HTMLImageElement)) return;
        const pos = props.getPos();
        if (pos === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        props.editor.chain().focus().setNodeSelection(pos).run();
      };
      dom.addEventListener("click", selectImage);
      const destroy = view.destroy?.bind(view);
      view.destroy = () => {
        dom.removeEventListener("click", selectImage);
        destroy?.();
      };
      const update = view.update?.bind(view);
      // The resize view commits dimensions but does not sync them on undo/redo.
      view.update = (node, decorations, innerDecorations) => {
        const accepted = update?.(node, decorations, innerDecorations) ?? false;
        if (accepted) currentNode = node;
        if (accepted && dom.dataset.resizeState !== "true") {
          const image = (view.dom as HTMLElement).querySelector("img");
          if (image) {
            image.style.width = node.attrs.width ? `${node.attrs.width}px` : "";
            image.style.height = node.attrs.height ? `${node.attrs.height}px` : "";
          }
        }
        return accepted;
      };
      return view;
    };
  },
  addAttributes() {
    return {
      ...this.parent?.(),
      layoutWidth: { default: null, rendered: false },
      layoutHeight: { default: null, rendered: false },
      layout: {
        default: null,
        parseHTML: element => element.getAttribute("data-layout"),
        renderHTML: attributes => attributes.layout === "left" || attributes.layout === "right" ? { "data-layout": attributes.layout } : {},
      },
    };
  },
});
