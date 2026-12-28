import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { Minus, Plus, X } from "lucide-react";
import { useModalDialog } from "../../hooks/useModalDialog";
import { useWorkspaceImage } from "../../hooks/useMarkdownImage";
import { fileName } from "../../services/chat/activity";
import { agentImagePath } from "../../services/chat/fileLinks";
import type { AgentItem } from "../../services/chat/native";
import "./AgentMessageImages.css";

type Image = NonNullable<AgentItem["images"]>[number];

const MarkdownImages = createContext<{ workspace: string; preview: (image: Image) => void } | null>(null);

// Keep the modal outside Markdown paragraphs, including in a streaming reply.
export function AgentMarkdownImages({ workspace, children }: { workspace: string; children: ReactNode }) {
  const [selected, setSelected] = useState<Image>();
  const value = useMemo(() => ({ workspace, preview: setSelected }), [workspace]);
  return <MarkdownImages.Provider value={value}>
    {children}
    {selected && <ImageDialog image={selected} onClose={() => setSelected(undefined)} />}
  </MarkdownImages.Provider>;
}

export function AgentMarkdownImage({ src, alt }: { src?: string; alt?: string }) {
  const context = useContext(MarkdownImages);
  const workspace = context?.workspace ?? "";
  const path = agentImagePath(workspace, src ?? "");
  const container = useRef<HTMLSpanElement>(null);
  const url = useWorkspaceImage(workspace, path, container);
  const [failed, setFailed] = useState<string>();
  const fallback = alt ? `[Image: ${alt}]` : "[Image]";
  if (!context || !path) return <span>{fallback}</span>;
  return <span ref={container} className="agent-markdown-image">
    {url && failed !== path
      ? <ImageButton image={{ name: alt || fileName(path), url }} onPreview={context.preview} onImageError={() => setFailed(path)} />
      : fallback}
  </span>;
}

function ImageButton({ image, onPreview, onImageError }: { image: Image; onPreview: (image: Image) => void; onImageError?: () => void }) {
  return <button type="button" aria-label={`Preview ${image.name}`} onClick={() => onPreview(image)}><img src={image.url} alt={image.name} loading="lazy" onError={onImageError} /></button>;
}

function ImageDialog({ image, onClose }: { image: Image; onClose: () => void }) {
  const dialog = useModalDialog();
  const [zoom, setZoom] = useState(0.75);
  return <dialog ref={dialog} className="agent-image-dialog" aria-label="Image preview" onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <header>
      <span>{image.name}</span>
      <div role="group" aria-label="Image zoom">
        <button type="button" aria-label="Zoom out" disabled={zoom <= 0.5} onClick={() => setZoom(value => Math.max(0.5, value - 0.25))}><Minus /></button>
        <button type="button" aria-label="Reset image zoom" onClick={() => setZoom(0.75)}><span>{Math.round(zoom * 100)}%</span></button>
        <button type="button" aria-label="Zoom in" disabled={zoom >= 4} onClick={() => setZoom(value => Math.min(4, value + 0.25))}><Plus /></button>
        <button type="button" aria-label="Close image preview" onClick={onClose}><X /></button>
      </div>
    </header>
    <div className="agent-image-viewport">
      <div className="agent-image-stage" style={{ width: `calc((90vw - 32px) * ${zoom})`, height: `calc((85dvh - 72px) * ${zoom})` }}>
        <img src={image.url} alt={image.name} />
      </div>
    </div>
  </dialog>;
}

export default function AgentMessageImages({ images, onImageError }: { images: Image[]; onImageError?: () => void }) {
  const [selected, setSelected] = useState<Image>();
  return <>
    <div className="agent-message-images">{images.map((image, index) => <ImageButton key={index} image={image} onPreview={setSelected} onImageError={onImageError} />)}</div>
    {selected && <ImageDialog image={selected} onClose={() => setSelected(undefined)} />}
  </>;
}
