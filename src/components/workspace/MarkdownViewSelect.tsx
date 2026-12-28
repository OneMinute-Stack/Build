import WorkspaceSelect from "./WorkspaceSelect";
import type { MarkdownView } from "../../hooks/useMarkdownView";
import "./MarkdownPreview.css";

export default function MarkdownViewSelect({ value, onChange }: { value: MarkdownView; onChange: (value: MarkdownView) => void }) {
  return <div className="markdown-view-select"><WorkspaceSelect label="Markdown view" value={value} menuClassName="markdown-view-menu"
    options={[{ value: "text", label: "Text Editor" }, { value: "preview", label: "Markdown Preview" }]}
    onChange={value => onChange(value === "preview" ? "preview" : "text")} /></div>;
}
