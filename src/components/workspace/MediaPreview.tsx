import { useEffect, useState } from "react";
import { closeWorkspaceMedia, mediaKind, openWorkspaceMedia } from "../../services/workspace";

export default function MediaPreview({ workspace, path }: { workspace: string; path: string }) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");
  const [dimensions, setDimensions] = useState("");
  const video = mediaKind(path) === "video";
  const name = path.split("/").pop();
  useEffect(() => {
    let live = true;
    let source: string | undefined;
    const release = (url: string) => { void closeWorkspaceMedia(url).catch(() => {}); };
    setSrc(""); setError(""); setDimensions("");
    void openWorkspaceMedia(workspace, path).then(url => {
      if (!live) { release(url); return; }
      source = url;
      setSrc(url);
    }, cause => { if (live) setError(String(cause)); });
    return () => { live = false; if (source) release(source); };
  }, [workspace, path]);
  return <div className="workspace-media-preview" aria-label={video ? "Video preview" : "Image preview"}>
    {error ? <p role="alert">{error}</p> : !src ? <p role="status">Opening {video ? "video" : "image"}…</p> : video
      ? <video src={src} aria-label={name} controls playsInline preload="metadata"
          onError={() => setError("This video could not be played. Its format or codec may be unsupported on this device.")} />
      : <img src={src} alt={name} onLoad={event => setDimensions(`${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight}`)}
          onError={() => setError("This image could not be decoded.")} />}
    {dimensions && <span className="workspace-image-dimensions">{dimensions}</span>}
  </div>;
}
