import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Excalidraw, MainMenu, FONT_FAMILY, getSceneVersion, CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawInitialDataState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import DocumentEmojiPicker from "./DocumentEmojiPicker";
import { insertCanvasEmoji } from "../../services/canvasEmoji";
import { canvasRadiusAction } from "./canvasRadiusAction";
import { canvasBoldAction } from "./canvasBoldAction";
import { useCanvasGrouping } from "../../hooks/useCanvasGrouping";
import { groupCanvasContents } from "../../services/canvasGrouping";
import { insertQuadrantChart } from "../../services/quadrantChart";
import type { ResearchCanvasData } from "../../services/research";
import { openUrl } from "@tauri-apps/plugin-opener";
import { youtubeVideo } from "../../services/researchAI/video";
import ResearchVideoPreview from "./ResearchVideoPreview";
import { fitCanvasLinks } from "../../services/canvasLinks";

(window as Window & { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH = "/excalidraw/";

export default function ResearchCanvas({ canvas, name, onChange, onOpenSource }: { canvas?: ResearchCanvasData; name: string; onChange: (canvas: ResearchCanvasData) => void; onOpenSource?: (source: { url: string }) => void }) {
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  const signature = useRef<string | null>(null);
  const published = useRef(canvas);
  const applying = useRef(false);
  const background = useRef<HTMLDivElement>(null);
  const openSource = (url: string) => { if (/^https?:\/\//i.test(url)) { if (onOpenSource) onOpenSource({ url }); else void openUrl(url); } };
  useCanvasGrouping(background, api);
  const [initialData] = useState<ExcalidrawInitialDataState>(() => ({
    elements: canvas ? fitCanvasLinks(canvas.elements) : undefined,
    files: canvas?.files,
    appState: {
      currentItemRoughness: 0,
      currentItemFontFamily: FONT_FAMILY.Helvetica,
      currentItemFillStyle: "solid",
      currentItemStrokeWidth: 1,
      gridSize: 20,
      viewBackgroundColor: "transparent",
      ...(canvas?.appState ?? {}),
    },
  } as ExcalidrawInitialDataState));
  useEffect(() => {
    if (!canvas || canvas === published.current || !api.current) return;
    published.current = canvas;
    applying.current = true;
    try {
      // addFiles populates the image cache from the current scene. Install the
      // elements first, without publishing the intermediate asset-less scene.
      api.current.updateScene({ elements: fitCanvasLinks(canvas.elements), captureUpdate: CaptureUpdateAction.IMMEDIATELY });
      api.current.addFiles(Object.values(canvas.files));
    } finally { applying.current = false; }
  }, [canvas]);
  const zoom = initialData.appState?.zoom?.value ?? 1;
  return <div ref={background} className="research-dotted-canvas" style={{
    "--research-dot-gap": `${20 * zoom}px`,
    "--research-dot-radius": `${zoom}px`,
    "--research-dot-x": `${(initialData.appState?.scrollX ?? 0) * zoom}px`,
    "--research-dot-y": `${(initialData.appState?.scrollY ?? 0) * zoom}px`,
  } as CSSProperties}><Excalidraw
    excalidrawAPI={value => { api.current = value; value.registerAction(canvasBoldAction); value.registerAction(canvasRadiusAction); }}
    renderTopRightUI={() => <div className="canvas-emoji-picker"><DocumentEmojiPicker onSelect={emoji => { if (api.current) insertCanvasEmoji(api.current, emoji); }} /></div>}
    initialData={initialData}
    theme="dark"
    name={name}
    handleKeyboardGlobally={false}
    aiEnabled={false}
    validateEmbeddable={url => !!youtubeVideo(url)}
    renderEmbeddable={element => youtubeVideo(element.link ?? '')
      ? <ResearchVideoPreview key={element.link} url={element.link!} onOpen={openSource} /> : <span>Unsupported video preview</span>}
    onLinkOpen={(element, event) => { event.preventDefault(); if (element.link) openSource(element.link); }}
    onScrollChange={(x, y, nextZoom) => {
      const style = background.current?.style;
      if (!style) return;
      style.setProperty("--research-dot-gap", `${20 * nextZoom.value}px`);
      style.setProperty("--research-dot-radius", `${nextZoom.value}px`);
      style.setProperty("--research-dot-x", `${x * nextZoom.value}px`);
      style.setProperty("--research-dot-y", `${y * nextZoom.value}px`);
    }}
    UIOptions={{ canvasActions: { toggleTheme: false, changeViewBackgroundColor: false, loadScene: false, saveToActiveFile: false, export: false } }}
    onChange={(elements, appState, files) => {
      if (applying.current) return;
      const { scrollX, scrollY, zoom } = appState;
      const next = `${getSceneVersion(elements)}:${scrollX}:${scrollY}:${zoom.value}:${Object.keys(files).join(",")}`;
      if (signature.current === next) return;
      const initial = signature.current === null;
      signature.current = next;
      if (initial) return;
      const liveElements = elements.filter(element => !element.isDeleted);
      const usedFiles = new Set<string>(liveElements.flatMap(element => element.type === "image" && element.fileId ? [element.fileId] : []));
      const nextCanvas: ResearchCanvasData = { engine: "excalidraw", version: 1, elements: liveElements, appState: { scrollX, scrollY, zoom: { value: zoom.value } }, files: Object.fromEntries(Object.entries(files).filter(([id]) => usedFiles.has(id))) };
      published.current = nextCanvas;
      onChange(nextCanvas);
    }}
  >
    <MainMenu>
      <MainMenu.Item icon={<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="4" y="4" width="16" height="16" rx="1" /><path d="M12 4v16M4 12h16" /></svg>} onSelect={() => {
        if (!api.current || !background.current) return;
        const styles = getComputedStyle(background.current);
        // Excalidraw applies its dark-mode inversion to scene colors.
        insertQuadrantChart(api.current, { text: styles.getPropertyValue("--ws-bg").trim(), border: styles.getPropertyValue("--ws-muted").trim(), accent: styles.getPropertyValue("--ws-default-accent").trim() });
      }}>Insert quadrant chart</MainMenu.Item>
      <MainMenu.Item shortcut={/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘⌥G" : "Ctrl+Alt+G"} onSelect={() => { if (api.current) groupCanvasContents(api.current); }}>Group with contents</MainMenu.Item>
      <MainMenu.DefaultItems.SaveAsImage />
      <MainMenu.DefaultItems.ClearCanvas />
    </MainMenu>
  </Excalidraw></div>;
}
