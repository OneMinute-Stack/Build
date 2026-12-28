import { mentionRanges } from "./workspaceContext";

type Node = { type: string; value?: string; children?: Node[]; data?: { hName: string; hProperties: { className: string } } };
const mention = (value: string): Node => ({ type: "contextMention", children: [{ type: "text", value }], data: { hName: "mark", hProperties: { className: "chat-context-mention" } } });

// Style workspace references in prose without changing links or source code.
export function remarkContextMentions() {
  return (tree: Node) => {
    function visit(node: Node) {
      if (["link", "linkReference", "code", "image", "imageReference"].includes(node.type) || !node.children) return;
      node.children = node.children.flatMap(child => {
        if (child.type !== "text" && child.type !== "inlineCode") { visit(child); return [child]; }
        const text = child.value ?? "";
        const ranges = mentionRanges(text);
        if (child.type === "inlineCode") return ranges.length === 1 && ranges[0].start === 0 && ranges[0].end === text.length ? [mention(text)] : [child];
        const parts: Node[] = [];
        let cursor = 0;
        for (const { start, end } of ranges) {
          if (start > cursor) parts.push({ type: "text", value: text.slice(cursor, start) });
          parts.push(mention(text.slice(start, end)));
          cursor = end;
        }
        if (cursor < text.length) parts.push({ type: "text", value: text.slice(cursor) });
        return parts;
      });
    }
    visit(tree);
  };
}
