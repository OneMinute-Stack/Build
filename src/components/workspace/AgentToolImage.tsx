import { useEffect, useState } from "react";
import { fileName, isActivityFailed, isActivityRunning } from "../../services/chat/activity";
import type { AgentItem, LoadImageView } from "../../services/chat/native";
import AgentMessageImages from "./AgentMessageImages";

// Mounted only when this call is expanded. Closing it releases the preview.
export default function AgentToolImage({ item, loadImageView }: { item: AgentItem; loadImageView?: LoadImageView }) {
  const path = item.paths?.[0] ?? "";
  const inline = item.images?.[0];
  const ready = !isActivityRunning(item) && !isActivityFailed(item) && item.status !== "interrupted";
  const [preview, setPreview] = useState<Awaited<ReturnType<LoadImageView>> | undefined>(inline);
  useEffect(() => {
    setPreview(inline);
    if (!ready || inline || !loadImageView) return;
    let active = true;
    void loadImageView(item.id, path).then(
      image => { if (active) setPreview(image); },
      () => { if (active) setPreview(null); },
    );
    return () => { active = false; };
  }, [item.id, path, inline, ready, loadImageView]);
  return <div className="agent-tool-image">
    {ready && (preview
      ? <AgentMessageImages images={[{ name: fileName(path) || "Viewed image", url: preview.url }]} onImageError={() => setPreview(null)} />
      : <span role="status">{preview === undefined && loadImageView ? "Loading image…" : "Image preview unavailable"}</span>)}
    {path && <div className="agent-tool-image-path">{preview?.currentFile && "Current workspace file · "}{path}</div>}
  </div>;
}
