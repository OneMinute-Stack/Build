import { useEffect, useRef, useState } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { AlignLeft, AlignCenter, AlignRight, AlignJustify, Palette } from "lucide-react";
import { useContextMenuFocus } from "../../hooks/useContextMenuFocus";

const alignments = [["left", AlignLeft], ["center", AlignCenter], ["right", AlignRight], ["justify", AlignJustify]] as const;

function FormattingPopover({ editor, anchor, position, onClose }: { editor: Editor; anchor: React.RefObject<HTMLButtonElement | null>; position: { x: number; y: number }; onClose: () => void }) {
  const selection = useRef(editor.state.selection.getBookmark());
  const fontSizeInput = useRef<HTMLInputElement>(null);
  const lineHeightInput = useRef<HTMLInputElement>(null);
  const { ref, position: fitted } = useContextMenuFocus(position.x, position.y, () => {
    // Outside pointerdown dismisses the popover before the native blur event.
    if (lineHeightInput.current && document.activeElement === lineHeightInput.current) applyLineHeight(lineHeightInput.current);
    if (fontSizeInput.current && document.activeElement === fontSizeInput.current) applyFontSize(fontSizeInput.current);
    onClose();
  }, anchor, ".research-document-pane");
  const active = useEditorState({ editor, selector: ({ editor }) => ({
    color: editor.getAttributes("textStyle").color ?? "",
    opacity: Math.round((editor.getAttributes("textStyle").opacity ?? 1) * 100),
    fontSize: editor.getAttributes("textStyle").fontSize?.replace(/px$/, "") ?? "",
    weight: editor.getAttributes("textStyle").fontWeight ?? (editor.isActive("bold") ? "700" : ""),
    lineHeight: editor.getAttributes(editor.isActive("normalCard") ? "normalCard" : editor.isActive("codeBlock") ? "codeBlock" : editor.isActive("heading") ? "heading" : "paragraph").lineHeight ?? "",
    alignment: editor.getAttributes(editor.isActive("normalCard") ? "normalCard" : editor.isActive("codeBlock") ? "codeBlock" : editor.isActive("heading") ? "heading" : "paragraph").textAlign ?? (editor.isActive("table") ? "center" : "left"),
  }) });
  const [opacity, setOpacity] = useState(active.opacity);
  useEffect(() => { setOpacity(active.opacity); }, [active.opacity]);
  const [fontSize, setFontSize] = useState(String(active.fontSize));
  useEffect(() => { setFontSize(String(active.fontSize)); }, [active.fontSize]);
  const applyFontSize = (input: HTMLInputElement) => {
    const value = input.value.trim();
    if (input.validity.badInput || (value !== "" && (!Number.isFinite(Number(value)) || Number(value) <= 0))) {
      setFontSize(String(active.fontSize));
      return;
    }
    const next = value === "" ? "" : String(Number(value));
    setFontSize(next);
    const chain = editor.chain().command(({ tr }) => { tr.setSelection(selection.current.resolve(tr.doc)); return true; });
    if (next) chain.setFontSize(`${next}px`).run();
    else chain.unsetFontSize().run();
  };
  const [lineHeight, setLineHeight] = useState(String(active.lineHeight));
  useEffect(() => { setLineHeight(String(active.lineHeight)); }, [active.lineHeight]);
  const applyLineHeight = (input: HTMLInputElement) => {
    const value = input.value.trim();
    if (input.validity.badInput || (value !== "" && (!Number.isFinite(Number(value)) || Number(value) < 0))) {
      setLineHeight(String(active.lineHeight));
      return;
    }
    const next = value === "" ? null : String(Number(value));
    setLineHeight(next ?? "");
    editor.chain().command(({ tr }) => { tr.setSelection(selection.current.resolve(tr.doc)); return true; })
      .updateAttributes("paragraph", { lineHeight: next }).updateAttributes("heading", { lineHeight: next }).updateAttributes("codeBlock", { lineHeight: next }).updateAttributes("normalCard", { lineHeight: next }).run();
  };
  return <div ref={ref} className="document-toolbar-menu document-text-formatting" role="dialog" aria-label="Text formatting options" style={fitted} onKeyDown={event => {
    event.stopPropagation();
    if (event.key === "Escape") { event.preventDefault(); onClose(); anchor.current?.focus(); }
  }}>
    <label>Text color<input type="color" aria-label="Text color" value={active.color || getComputedStyle(anchor.current!).getPropertyValue("--ws-text").trim()} onChange={event => editor.chain().focus().setColor(event.target.value).run()} /></label>
    <label>Opacity<output>{opacity}%</output></label>
    <input className="document-text-opacity" type="range" min="0" max="100" step="1" aria-label="Text opacity" aria-valuetext={`${opacity}%`} value={opacity} onInput={event => {
      const value = Number(event.currentTarget.value);
      setOpacity(value);
      // WebKit reports continuous range updates through input. Restore the
      // document selection without stealing focus from the native slider.
      editor.chain().command(({ tr }) => { tr.setSelection(selection.current.resolve(tr.doc)); return true; })
        .setMark("textStyle", { opacity: value === 100 ? null : value / 100 }).removeEmptyTextStyle().run();
    }} />
    <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => editor.chain().focus().unsetColor().run()}>Reset text color</button>
    <div className="document-menu-separator" />
    <label>Font size<span className="document-line-height"><input ref={fontSizeInput} type="number" aria-label="Font size" min="0" step="any" placeholder="Default" title="Font size in pixels. Clear to restore default." value={fontSize} onChange={event => setFontSize(event.target.value)} onBlur={event => applyFontSize(event.currentTarget)} onKeyDown={event => {
      if (event.key === "Enter") { event.preventDefault(); applyFontSize(event.currentTarget); editor.commands.focus(); }
    }} /><span aria-hidden="true">px</span></span></label>
    <label>Font weight<select aria-label="Font weight" value={active.weight} onChange={event => {
      editor.chain().focus().unsetBold().setMark("textStyle", { fontWeight: event.target.value || null }).removeEmptyTextStyle().run();
    }}><option value="">Default</option><option value="300">Light</option><option value="400">Regular</option><option value="500">Medium</option><option value="600">Semibold</option><option value="700">Bold</option><option value="800">Extra bold</option></select></label>
    <div className="document-menu-separator" />
    <label>Line height<span className="document-line-height"><input ref={lineHeightInput} type="number" aria-label="Line height" min="0" step="0.05" placeholder="Default" title="Line-height multiplier. Clear to restore default." value={lineHeight} onChange={event => setLineHeight(event.target.value)} onBlur={event => applyLineHeight(event.currentTarget)} onKeyDown={event => {
      if (event.key === "Enter") { event.preventDefault(); applyLineHeight(event.currentTarget); editor.commands.focus(); }
    }} /><span aria-hidden="true">×</span></span></label>
    <div className="document-menu-separator" />
    <span>Alignment</span>
    <div className="document-alignment-controls" role="group" aria-label="Paragraph alignment">
      {alignments.map(([value, Icon]) => <button key={value} type="button" className="document-toolbar-icon" title={`Align ${value}`} aria-label={`Align ${value}`} aria-pressed={active.alignment === value} onMouseDown={event => event.preventDefault()} onClick={() => editor.chain().focus().setTextAlign(value).run()}><Icon size={16} strokeWidth={1.5} /></button>)}
    </div>
  </div>;
}

export default function DocumentTextFormatting({ editor }: { editor: Editor }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  return <>
    <button ref={anchor} type="button" className="document-toolbar-icon" aria-label="Text formatting" title="Text color, font size, font weight, line height and alignment" aria-haspopup="dialog" aria-expanded={!!position} onMouseDown={event => event.preventDefault()} onClick={() => {
      const rect = anchor.current!.getBoundingClientRect();
      setPosition(position ? null : { x: rect.left, y: rect.bottom + 8 });
    }}><Palette size={16} strokeWidth={1.5} aria-hidden="true" /></button>
    {position && <FormattingPopover editor={editor} anchor={anchor} position={position} onClose={() => setPosition(null)} />}
  </>;
}
