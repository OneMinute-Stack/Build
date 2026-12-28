import { useEffect, useMemo, useState } from "react";
import { generateHTML } from "@tiptap/react";
import { researchDocumentExtensions } from "./useResearchDocument";
import { templateCanvasPreview } from "../services/templateCanvasPreview";
import type { ResearchBoard } from "../services/research";

export function useTemplatePreview(board: ResearchBoard) {
  const document = useMemo(() => {
    try { return board.document ? generateHTML(board.document, researchDocumentExtensions) : ""; }
    catch { return ""; }
  }, [board.document]);
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true, url = "";
    setImage(""); setError("");
    if (board.canvas?.elements.length) {
      void templateCanvasPreview(board.canvas).then(blob => {
        if (!live) return;
        url = URL.createObjectURL(blob);
        setImage(url);
      }).catch(() => { if (live) setError("Canvas preview unavailable"); });
    }
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [board.canvas]);
  return { document, image, error };
}
