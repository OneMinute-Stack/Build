import { useRef, useState } from "react";
import { EditorContent, type JSONContent } from "@tiptap/react";
import DocumentToolbar from "./DocumentToolbar";
import { useResearchDocument } from "../../hooks/useResearchDocument";

export default function ResearchDocument({ content, onChange }: { content?: JSONContent; onChange: (content: JSONContent) => void }) {
  const { editor, error, insertImage } = useResearchDocument(content, onChange);
  const image = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState(false);
  if (!editor) return null;
  return <div className="research-document">
    <div className="research-document-header">
    <DocumentToolbar editor={editor} onLink={() => setLink(value => !value)} onImage={() => image.current?.click()} linkOpen={link} />
    {link && <form className="research-document-link" onSubmit={event => { event.preventDefault(); const href = String(new FormData(event.currentTarget).get("url") ?? "").trim(); if (href && !/^https?:\/\//i.test(href)) return; const chain = editor.chain().focus().extendMarkRange("link"); if (href) chain.setLink({ href }).run(); else chain.unsetLink().run(); setLink(false); }}><input name="url" aria-label="Link URL" placeholder="https://example.com" defaultValue={editor.getAttributes("link").href ?? ""} pattern="https?://.*" /><button type="submit">Apply</button><button type="button" onClick={() => setLink(false)}>Cancel</button></form>}
    </div>
    <input ref={image} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void insertImage(file); }} />
    {error && <p role="alert">{error}</p>}
    <EditorContent editor={editor} />
  </div>;
}
