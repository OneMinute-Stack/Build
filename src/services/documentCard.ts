import { Node, mergeAttributes } from "@tiptap/react";

export const DocumentCard = Node.create({
  name: "normalCard",
  group: "block",
  content: "inline*",
  defining: true,
  parseHTML() { return [{ tag: 'div[data-type="normal-card"]' }]; },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": "normal-card" }), 0];
  },
  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.isActive(this.name) && this.editor.state.selection.$from.parent.content.size === 0
        ? this.editor.commands.setParagraph()
        : false,
    };
  },
});
