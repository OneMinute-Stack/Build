type MarkdownNode = { type: string; value?: string; url?: string; children?: MarkdownNode[] };
export function directionBoardUrl(id: string) { return `#research/${encodeURIComponent(id)}`; }

// Link an existing mention, never append copy to the assistant's answer.
export function remarkDirectionLink({ url }: { url?: string }) {
  return (tree: MarkdownNode) => {
    if (!url) return;
    let linked = false;
    const containsLink = (node: MarkdownNode): boolean => node.type === 'link' && node.url === url || !!node.children?.some(containsLink);
    if (containsLink(tree)) return;
    function visit(node: MarkdownNode) {
      if (linked || ['link', 'code', 'inlineCode', 'image'].includes(node.type) || !node.children) return;
      node.children = node.children.flatMap(child => {
        if (linked) return [child];
        if (child.type !== 'text') { visit(child); return [child]; }
        const match = /\bProduct Design Direction(?: board)?\b|\bdetailed research\b/i.exec(child.value ?? '');
        if (!match) return [child];
        linked = true;
        const value = child.value!;
        return [
          ...(match.index ? [{ type: 'text', value: value.slice(0, match.index) }] : []),
          { type: 'link', url, children: [{ type: 'text', value: match[0] }] },
          ...(match.index + match[0].length < value.length ? [{ type: 'text', value: value.slice(match.index + match[0].length) }] : []),
        ];
      });
    }
    visit(tree);
  };
}
