import { Fragment, useEffect, useRef, useState } from "react";
import { closeHistory } from "@tiptap/pm/history";
import { NodeSelection } from "@tiptap/pm/state";
import { useEditorState, type Editor } from "@tiptap/react";
import { PanelLeft, PanelRight, RectangleHorizontal, Minus, Bold, Italic, Underline, Strikethrough, List, ListOrdered, ListTodo, CodeXml, Table2, Link, Image, Ellipsis, ChevronDown, BetweenHorizontalStart, BetweenVerticalStart, Trash2, type LucideIcon } from "lucide-react";
import { useContextMenuFocus } from "../../hooks/useContextMenuFocus";
import { useDocumentToolbarLayout } from "../../hooks/useDocumentToolbarLayout";
import { placeTextAfterImage } from "../../services/documentImage";
import DocumentTextFormatting from "./DocumentTextFormatting";
import DocumentEmojiPicker from "./DocumentEmojiPicker";

type Action = { label: string; icon: LucideIcon; group: number; active?: boolean; run: () => void };
function OverflowMenu({ actions, position, anchor, onClose }: { actions: Action[]; position: { x: number; y: number }; anchor: React.RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const { ref, position: fitted } = useContextMenuFocus(position.x, position.y, onClose, anchor, ".research-document-pane");
  useEffect(() => {
    const scroll = (event: Event) => { if (!ref.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener("scroll", scroll, true);
    return () => document.removeEventListener("scroll", scroll, true);
  }, [onClose]);
  return <div ref={ref} className="document-toolbar-menu" role="menu" aria-label="More formatting" style={fitted} onKeyDown={event => {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") { onClose(); anchor.current?.focus(); return; }
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]'));
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown" ? (index + 1) % items.length : event.key === "ArrowUp" ? (index - 1 + items.length) % items.length : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : -1;
    if (next >= 0) { event.preventDefault(); items[next]?.focus(); }
  }}>
    {actions.map((action, index) => <Fragment key={action.label}>
      {index > 0 && action.group !== actions[index - 1].group && <div role="separator" className="document-menu-separator" />}
      <button type="button" role="menuitemcheckbox" aria-checked={!!action.active} onClick={() => { onClose(); action.run(); }}><action.icon size={16} strokeWidth={1.5} aria-hidden="true" /><span>{action.label}</span></button>
    </Fragment>)}
  </div>;
}

export default function DocumentToolbar({ editor, onLink, onImage, linkOpen }: { editor: Editor; onLink: () => void; onImage: () => void; linkOpen: boolean }) {
  const active = useEditorState({ editor, selector: ({ editor }) => ({
    bold: editor.isActive("bold") || Number(editor.getAttributes("textStyle").fontWeight) >= 600, italic: editor.isActive("italic"), underline: editor.isActive("underline"), strike: editor.isActive("strike"),
    bullet: editor.isActive("bulletList"), ordered: editor.isActive("orderedList"), task: editor.isActive("taskList"), code: editor.isActive("codeBlock"), card: editor.isActive("normalCard"), table: editor.isActive("table"), link: editor.isActive("link"),
    image: editor.isActive("image"), imageLayout: editor.getAttributes("image").layout,
    heading: editor.isActive("heading") ? String(editor.getAttributes("heading").level) : "paragraph",
  }) });
  const imageActions: Action[] = active.image ? [
    { label: "Text beside image (image left)", icon: PanelLeft, group: -1, active: active.imageLayout === "left", run: () => { editor.chain().focus().updateAttributes("image", { layout: "left" }).command(({ tr }) => placeTextAfterImage(tr)).run(); } },
    { label: "Text beside image (image right)", icon: PanelRight, group: -1, active: active.imageLayout === "right", run: () => { editor.chain().focus().updateAttributes("image", { layout: "right" }).command(({ tr }) => placeTextAfterImage(tr)).run(); } },
    { label: "Full-width image", icon: RectangleHorizontal, group: -1, active: !active.imageLayout, run: () => { editor.chain().focus().updateAttributes("image", { layout: null }).run(); } },
  ] : [];
  const actions: Action[] = [
    ...imageActions,
    { label: "Bold", icon: Bold, group: 0, active: active.bold, run: () => { const chain = editor.chain().focus().setMark("textStyle", { fontWeight: null }).removeEmptyTextStyle(); if (active.bold) chain.unsetBold().run(); else chain.setBold().run(); } },
    { label: "Italic", icon: Italic, group: 0, active: active.italic, run: () => { editor.chain().focus().toggleItalic().run(); } },
    { label: "Underline", icon: Underline, group: 0, active: active.underline, run: () => { editor.chain().focus().toggleUnderline().run(); } },
    { label: "Strikethrough", icon: Strikethrough, group: 0, active: active.strike, run: () => { editor.chain().focus().toggleStrike().run(); } },
    { label: "Bullet list", icon: List, group: 1, active: active.bullet, run: () => { editor.chain().focus().toggleBulletList().run(); } },
    { label: "Numbered list", icon: ListOrdered, group: 1, active: active.ordered, run: () => { editor.chain().focus().toggleOrderedList().run(); } },
    { label: "Checklist", icon: ListTodo, group: 1, active: active.task, run: () => { editor.chain().focus().toggleTaskList().run(); } },
    { label: "Code block", icon: CodeXml, group: 1, active: active.code, run: () => { editor.chain().focus().toggleCodeBlock().run(); } },
    { label: "Normal card", icon: RectangleHorizontal, group: 1, active: active.card, run: () => { editor.chain().focus().toggleNode("normalCard", "paragraph").run(); } },
    { label: "Insert table", icon: Table2, group: 2, active: active.table, run: () => { editor.chain().focus().command(({ tr }) => { closeHistory(tr); return true; }).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); } },
    { label: "Add or edit link", icon: Link, group: 2, active: active.link || linkOpen, run: onLink },
    { label: "Insert image", icon: Image, group: 2, run: onImage },
    { label: "Insert divider", icon: Minus, group: 2, run: () => { editor.chain().focus().command(({ tr }) => { closeHistory(tr); return true; }).setHorizontalRule().run(); } },
  ];
  const { ref, count } = useDocumentToolbarLayout(actions.map(action => action.group));
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  useEffect(() => { setPosition(null); }, [count]);
  const tableActions: Action[] = active.table ? [
    { label: "Select table", icon: Table2, group: 3, run: () => {
      editor.chain().focus().command(({ tr }) => {
        const { $from } = tr.selection;
        for (let depth = $from.depth; depth > 0; depth--) {
          if ($from.node(depth).type.name === "table") {
            tr.setSelection(NodeSelection.create(tr.doc, $from.before(depth))); return true;
          }
        }
        return false;
      }).run();
    } },
    { label: "Add table row", icon: BetweenHorizontalStart, group: 3, run: () => { editor.chain().focus().addRowAfter().run(); } },
    { label: "Add table column", icon: BetweenVerticalStart, group: 3, run: () => { editor.chain().focus().addColumnAfter().run(); } },
    { label: "Delete table", icon: Trash2, group: 3, run: () => { editor.chain().focus().deleteTable().run(); } },
  ] : [];
  const overflow = [...(count < actions.length ? actions.slice(count) : actions), ...tableActions];
  return <div ref={ref} className="research-document-tools" role="toolbar" aria-label="Document formatting">
    <div className="document-block-select"><select aria-label="Text style" title="Paragraph or heading" value={active.heading} data-active={active.heading !== "paragraph"} onChange={event => {
      const value = event.target.value;
      if (value === "paragraph") editor.chain().focus().setParagraph().run();
      else editor.chain().focus().setHeading({ level: Number(value) as 1 | 2 | 3 }).run();
    }}><option value="paragraph">Paragraph</option><option value="1">Heading 1</option><option value="2">Heading 2</option><option value="3">Heading 3</option></select><ChevronDown size={12} strokeWidth={1.5} aria-hidden="true" /></div>
    <span className="document-toolbar-separator" aria-hidden="true" />
    {actions.slice(0, count).map((action, index) => <Fragment key={action.label}>
      {index > 0 && action.group !== actions[index - 1].group && <span className="document-toolbar-separator" aria-hidden="true" />}
      <button type="button" className="document-toolbar-icon" title={action.label} aria-label={action.label} aria-pressed={!!action.active} onMouseDown={event => event.preventDefault()} onClick={action.run}><action.icon size={16} strokeWidth={1.5} aria-hidden="true" /></button>
    </Fragment>)}
    <DocumentTextFormatting editor={editor} />
    <DocumentEmojiPicker onSelect={symbol => editor.chain().focus().insertContent(symbol).run()} />
    <button ref={anchor} type="button" className="document-toolbar-icon" title="More formatting" aria-label="More formatting" aria-haspopup="menu" aria-expanded={!!position} onClick={() => { const rect = anchor.current!.getBoundingClientRect(); setPosition(position ? null : { x: rect.right - 220, y: rect.bottom + 8 }); }}><Ellipsis size={16} strokeWidth={1.5} aria-hidden="true" /></button>
    {position && <OverflowMenu actions={overflow} position={position} anchor={anchor} onClose={() => setPosition(null)} />}
  </div>;
}
