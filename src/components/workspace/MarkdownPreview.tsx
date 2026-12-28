import { useRef, useState, type ComponentProps } from "react";
import Markdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { editor } from "monaco-editor";
import { useMarkdownContent } from "../../hooks/useMarkdownContent";
import { useMarkdownImage } from "../../hooks/useMarkdownImage";
import { markdownFileTarget } from "../../services/markdownPreview";
import "./MarkdownPreview.css";

function MarkdownImage({ workspace, path, source, alt, ...props }: ComponentProps<"img"> & { workspace: string; path: string; source: string }) {
  const src = useMarkdownImage(workspace, path, source);
  // Not lazy: pictures that load during a jump to a heading would push it out of view.
  return src ? <img {...props} src={src} alt={alt ?? ""} /> : <span className="markdown-image-placeholder">{alt || "Image unavailable"}</span>;
}

export default function MarkdownPreview({ workspace, path, model, onOpen }: {
  workspace: string; path: string; model: editor.ITextModel; onOpen: (path: string) => void;
}) {
  const content = useMarkdownContent(model);
  const root = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  function open(href: string) {
    if (href.startsWith("#")) {
      let fragment: string;
      try { fragment = decodeURIComponent(href.slice(1)); } catch { return; }
      const counts = new Map<string, number>();
      const heading = [...(root.current?.querySelectorAll("h1, h2, h3, h4, h5, h6") ?? [])].find(node => {
        const slug = (node.textContent ?? "").toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
        const count = counts.get(slug) ?? 0;
        counts.set(slug, count + 1);
        return (count ? `${slug}-${count}` : slug) === fragment;
      });
      // Sanitizing prefixes ids written in the document, as GitHub does.
      const target = heading ?? root.current?.querySelector(`[id="user-content-${CSS.escape(fragment)}"]`);
      target?.scrollIntoView({ block: "start" });
    } else if (/^https?:\/\//i.test(href)) {
      void openUrl(href).catch(cause => setError(String(cause)));
    } else {
      const target = markdownFileTarget(workspace, path, href);
      if (target) onOpen(target.path);
    }
  }
  return <div ref={root} className="markdown-preview" role="region" aria-label="Markdown preview" tabIndex={0}>
    {error && <p role="alert">{error}</p>}
    {/* Projects are untrusted: HTML must pass the GitHub-style allowlist after it is parsed. */}
    <article><Markdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, rehypeSanitize]} components={{
      a: ({ href, children, title }) => <a href={href} title={title} onClick={event => { event.preventDefault(); if (href) open(href); }}>{children}</a>,
      img: ({ node: _node, src, ...props }) => <MarkdownImage {...props} workspace={workspace} path={path} source={src ?? ""} />,
      // Sources skip the project's image reader, so <picture> shows its fallback image.
      picture: ({ children }) => <>{children}</>,
      source: () => null,
    }}>{content}</Markdown></article>
  </div>;
}
