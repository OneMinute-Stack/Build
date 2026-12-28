import { usePreference } from "./usePreferences";
import { useEffect, useState, useRef, type RefObject } from "react";
import { importReferences } from "../services/importResolution";
import { monaco } from "../services/monaco";
import type { createEditorIntelligence } from "../services/editorIntelligence";

export function useEditorIntelligence(editor: RefObject<monaco.editor.IStandaloneCodeEditor | null>, workspace: string, open: (path: string, target?: monaco.IRange | monaco.IPosition) => Promise<void>, notify: (message: string) => void) {
  const indexing = usePreference("indexing"), exclusions = usePreference("exclusions");
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    const clear = () => setGeneration(value => value + 1);
    window.addEventListener("build-clear-index", clear);
    return () => window.removeEventListener("build-clear-index", clear);
  }, []);
  const openRef = useRef(open); openRef.current = open;
  useEffect(() => {
    if (!indexing) return;
    let disposed = false;
    let service: Promise<ReturnType<typeof createEditorIntelligence>> | undefined;
    let reported = false;
    const getService = () => service ??= import("../services/editorIntelligence").then(module => module.createEditorIntelligence(workspace, exclusions));
    const selector = ["typescript", "javascript"].map(language => ({ language, scheme: "workspace" }));
    const report = (error: unknown) => { if (!disposed && !reported) { reported = true; notify(`Editor intelligence: ${String(error)}`); } };
    const links = monaco.languages.registerLinkProvider(selector, {
      provideLinks(model) {
        return { links: importReferences(model.getValue()).map(reference => ({
          range: monaco.Range.fromPositions(model.getPositionAt(reference.start), model.getPositionAt(reference.end)),
          url: monaco.Uri.from({ scheme: "workspace-import", path: "/", query: JSON.stringify({ from: model.uri.path.slice(1), specifier: reference.specifier }) }),
          tooltip: "Go to source",
        })) };
      },
    });
    const linkOpener = monaco.editor.registerLinkOpener({
      async open(uri) {
        if (disposed || uri.scheme !== "workspace-import") return false;
        try {
          const { from, specifier } = JSON.parse(uri.query);
          const intelligence = await getService();
          const path = await intelligence.resolveImport(from, specifier);
          if (!disposed && path) await openRef.current(path);
          else if (!disposed) notify(`Cannot resolve import: ${specifier}`);
        } catch (error) { report(error); }
        return true;
      },
    });
    const hover = monaco.languages.registerHoverProvider(selector, {
      async provideHover(model, position, token) {
        const version = model.getVersionId();
        try {
          const intelligence = await getService();
          const worker = await intelligence.prepare(model, token);
          if (disposed || token.isCancellationRequested || model.isDisposed()) return;
          const info = await worker.getQuickInfoAtPosition(model.uri.toString(), model.getOffsetAt(position));
          if (!info || disposed || token.isCancellationRequested || model.isDisposed() || model.getVersionId() !== version) return;
          const text = (parts: { text: string }[] | undefined) => parts?.map(part => part.text).join('') ?? '';
          return {
            range: intelligence.range(model.uri.path.slice(1), info.textSpan.start, info.textSpan.length),
            contents: [{ value: `\`\`\`typescript\n${text(info.displayParts)}\n\`\`\`` }, { value: text(info.documentation) }],
          };
        } catch (error) { if (!token.isCancellationRequested) report(error); return; }
      },
    });
    const definition = monaco.languages.registerDefinitionProvider(selector, {
      async provideDefinition(model, position, token) {
        const version = model.getVersionId();
        try {
          const intelligence = await getService();
          const worker = await intelligence.prepare(model, token);
          if (disposed || token.isCancellationRequested || model.isDisposed()) return [];
          const entries: readonly { fileName: string; textSpan: { start: number; length: number } }[] = await worker.getDefinitionAtPosition(model.uri.toString(), model.getOffsetAt(position)) ?? [];
          if (disposed || token.isCancellationRequested || model.isDisposed() || model.getVersionId() !== version) return [];
          return entries.flatMap(entry => {
            const uri = monaco.Uri.parse(entry.fileName);
            if (uri.scheme !== "workspace") return [];
            const range = intelligence.range(uri.path.slice(1), entry.textSpan.start, entry.textSpan.length);
            return range ? [{ uri, range }] : [];
          });
        } catch (error) { if (!token.isCancellationRequested) report(error); return []; }
      },
    });
    const opener = monaco.editor.registerEditorOpener({
      async openCodeEditor(source, uri, target) {
        if (disposed || source !== editor.current || uri.scheme !== "workspace") return false;
        await openRef.current(uri.path.slice(1), target);
        return true;
      },
    });
    return () => { disposed = true; links.dispose(); linkOpener.dispose(); hover.dispose(); definition.dispose(); opener.dispose(); void service?.then(value => value.dispose()); };
  }, [editor, workspace, notify, indexing, exclusions, generation]);
}
