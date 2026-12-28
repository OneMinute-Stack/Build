import { moveTabBefore } from "../services/tabNavigation";
import { usePreference } from "./usePreferences";
import { readPreferences } from "../services/settings/preferences";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEditorIntelligence } from "./useEditorIntelligence";
import { useEditorFormatting } from "./useEditorFormatting";
import { editorTheme } from "../services/editorTheme";
import { monaco } from "../services/monaco";
import { useEditorTypography } from "./useEditorTypography";
import { readEditorRecovery, saveEditorRecovery, type EditorRecovery } from "../services/ideSession";
import { mediaKind, readFile, saveFile, type FileTab } from "../services/workspace";
import { applySearchEdits, type SearchFile, type SearchMatch } from "../services/search";
type Document = { model: monaco.editor.ITextModel; revision: string; savedVersion: number; view: monaco.editor.ICodeEditorViewState | null; listener: monaco.IDisposable; saving: boolean };
export function useWorkspaceEditor(workspace: string, light = false) {
  const typography = useEditorTypography();
  const tabSize = usePreference("tabSize"), wordWrap = usePreference("wordWrap");
  const autoSave = usePreference("autoSave");
  const colors = usePreference("codeColors")[light ? "light" : "dark"];
  useLayoutEffect(() => {
    monaco.editor.defineTheme("oms", editorTheme(light, colors));
  }, [light, colors]);
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const documents = useRef(new Map<string, Document>());
  const mediaTabs = useRef(new Set<string>());
  const persist = useRef(() => {});
  const [restored, setRestored] = useState(false);
  const recovery = useRef<Promise<void> | null>(null);
  const opening = useRef(new Map<string, Promise<void>>());
  const activeRef = useRef<string | null>(null);
  const sequence = useRef(0);
  const alive = useRef(true);
  const [tabs, setTabs] = useState<FileTab[]>([]);
  const tabsRef = useRef(tabs); tabsRef.current = tabs;
  const [active, setActive] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const updateTab = useCallback((path: string, patch: Partial<Pick<FileTab, "dirty" | "saving">>) => setTabs(current => {
    let changed = false;
    const next = current.map(tab => {
      if (tab.id !== path || Object.entries(patch).every(([key, value]) => tab[key as "dirty" | "saving"] === value)) return tab;
      changed = true;
      return { ...tab, ...patch };
    });
    return changed ? next : current;
  }), []);
  const activate = useCallback((path: string | null) => {
    const previous = activeRef.current && documents.current.get(activeRef.current);
    if (previous) previous.view = editor.current?.saveViewState() ?? null;
    activeRef.current = path; setActive(path);
    const doc = path ? documents.current.get(path) : undefined;
    editor.current?.setModel(doc?.model ?? null);
    if (doc?.view) editor.current?.restoreViewState(doc.view);
    const position = editor.current?.getPosition();
    setCursor({ line: position?.lineNumber ?? 1, column: position?.column ?? 1 });
  }, []);
  useEffect(() => {
    alive.current = true;
    const instance = monaco.editor.create(host.current!, { model: null, theme: "oms", automaticLayout: true, ...typography, bracketPairColorization: { enabled: true }, minimap: { enabled: false }, scrollBeyondLastLine: false, padding: { top: 12 }, tabSize: 2, ariaLabel: "File editor", fixedOverflowWidgets: true });
    editor.current = instance;
    let disposed = false, ready = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let queue = Promise.resolve();
    const checkpoint = () => {
      clearTimeout(timer);
      if (!ready) return;
      const snapshot: EditorRecovery = { version: 1, active: activeRef.current, files: tabsRef.current.map(tab => {
        const doc = documents.current.get(tab.id);
        return { path: tab.id, view: doc ? activeRef.current === tab.id ? instance.saveViewState() : doc.view : null,
          ...(doc && doc.model.getAlternativeVersionId() !== doc.savedVersion ? { draft: doc.model.getValue(), revision: doc.revision } : {}) };
      }) };
      queue = queue.then(() => saveEditorRecovery(workspace, snapshot)).catch(cause => { if (!disposed) setMessage(`Could not save editor recovery: ${cause}`); });
    };
    persist.current = () => { clearTimeout(timer); timer = setTimeout(checkpoint, 250); };
    const listener = instance.onDidChangeCursorPosition(e => { setCursor({ line: e.position.lineNumber, column: e.position.column }); persist.current(); });
    const scroll = instance.onDidScrollChange(() => persist.current());
    const changed = instance.onDidChangeModelContent(() => persist.current());
    window.addEventListener("pagehide", checkpoint);
    const visibility = () => { if (document.visibilityState === "hidden") checkpoint(); };
    document.addEventListener("visibilitychange", visibility);
    recovery.current = readEditorRecovery(workspace).then(async snapshot => {
      if (disposed) return;
      const restoredTabs: FileTab[] = [];
      if (snapshot?.version === 1 && Array.isArray(snapshot.files)) {
        for (const saved of snapshot.files) {
          if (disposed) return;
          if (typeof saved.path !== "string" || restoredTabs.some(tab => tab.id === saved.path)) continue;
          try {
            const kind = mediaKind(saved.path);
            if (kind) {
              mediaTabs.current.add(saved.path);
              restoredTabs.push({ kind, id: saved.path, title: saved.path.split("/").pop()!, dirty: false, saving: false });
              continue;
            }
            let file;
            try { file = await readFile(workspace, saved.path); }
            catch (cause) { if (typeof saved.draft !== "string") throw cause; file = { content: "", revision: saved.revision ?? "missing" }; }
            if (disposed) return;
            const model = monaco.editor.createModel(file.content, undefined, monaco.Uri.from({ scheme: "workspace", path: `/${saved.path}` }));
            const doc: Document = { model, revision: file.revision, savedVersion: model.getAlternativeVersionId(), view: saved.view ?? null, listener: { dispose() {} }, saving: false };
            if (typeof saved.draft === "string" && saved.draft !== file.content) {
              model.setValue(saved.draft);
              doc.revision = saved.revision ?? file.revision;
            }
            doc.listener = model.onDidChangeContent(() => updateTab(saved.path, { dirty: model.getAlternativeVersionId() !== doc.savedVersion }));
            documents.current.set(saved.path, doc);
            restoredTabs.push({ kind: "file", id: saved.path, title: saved.path.split("/").pop()!, dirty: model.getAlternativeVersionId() !== doc.savedVersion, saving: false });
          } catch (cause) { if (!disposed) setMessage(`Could not restore ${saved.path}: ${cause}`); }
        }
      }
      if (disposed) return;
      tabsRef.current = restoredTabs; setTabs(restoredTabs);
      activate(restoredTabs.some(tab => tab.id === snapshot?.active) ? snapshot!.active : restoredTabs[0]?.id ?? null);
      ready = true;
    }).catch(cause => { if (!disposed) setMessage(`Could not restore editor session: ${cause}`); }).finally(() => {
      if (!disposed) setRestored(true);
    });
    return () => {
      checkpoint(); disposed = true; clearTimeout(timer); persist.current = () => {};
      window.removeEventListener("pagehide", checkpoint); document.removeEventListener("visibilitychange", visibility);
      alive.current = false; sequence.current++;
      listener.dispose(); scroll.dispose(); changed.dispose(); instance.dispose(); editor.current = null;
      for (const doc of documents.current.values()) { doc.listener.dispose(); doc.model.dispose(); }
      documents.current.clear(); mediaTabs.current.clear();
    };
  }, []);
  useEffect(() => { if (restored) persist.current(); }, [tabs, active, restored]);

  useEffect(() => {
    const instance = editor.current;
    if (!instance) return;
    instance.updateOptions({ ...typography, wordWrap: wordWrap ? "on" : "off", tabSize });
    const apply = () => instance.getModel()?.updateOptions({ tabSize });
    apply();
    const listener = instance.onDidChangeModel(apply);
    return () => listener.dispose();
  }, [typography, tabSize, wordWrap]);

  useEffect(() => {
    const instance = editor.current;
    if (!instance || !autoSave) return;
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const listener = instance.onDidChangeModelContent(() => {
      const path = activeRef.current;
      if (!path) return;
      const doc = documents.current.get(path);
      if (!doc) return;
      clearTimeout(timers.get(path));
      timers.set(path, setTimeout(() => {
        timers.delete(path);
        if (documents.current.get(path) === doc && !instance.getOption(monaco.editor.EditorOption.readOnly) && !document.querySelector(".unsaved-dialog[open]")) void save(path);
      }, 1000));
    });
    return () => { listener.dispose(); timers.forEach(timer => clearTimeout(timer)); };
  }, [autoSave]);
  useEditorFormatting(editor, workspace, setMessage);
  useEditorIntelligence(editor, workspace, open, setMessage);
  function reveal(target?: monaco.IRange | monaco.IPosition) {
    if (!target) return;
    const range = "startLineNumber" in target ? target : monaco.Range.fromPositions(target);
    editor.current?.setSelection(range);
    editor.current?.revealRangeInCenterIfOutsideViewport(range);
  }
  async function open(path: string, target?: monaco.IRange | monaco.IPosition) {
    // The Explorer can be ready before the saved tabs. Honour that first click
    // after recovery, unless the user has already left this workspace.
    if (!restored) {
      const pending = recovery.current;
      await pending;
      if (!alive.current || pending !== recovery.current) return;
    }
    const selection = ++sequence.current;
    const kind = mediaKind(path);
    if (kind) {
      if (!mediaTabs.current.has(path)) {
        mediaTabs.current.add(path);
        setTabs(current => [...current, { kind, id: path, title: path.split("/").pop()!, dirty: false, saving: false }]);
      }
      activate(path); setLoading(false); setMessage(""); return;
    }
    if (documents.current.has(path)) { activate(path); reveal(target); setLoading(false); return; }
    setLoading(true); setMessage("");
    let request = opening.current.get(path);
    if (!request) {
      request = (async () => {
        const file = await readFile(workspace, path);
        if (!alive.current) return;
        const model = monaco.editor.createModel(file.content, undefined, monaco.Uri.from({ scheme: "workspace", path: `/${path}` }));
        const doc: Document = { model, revision: file.revision, savedVersion: model.getAlternativeVersionId(), view: null, listener: { dispose() { } }, saving: false };
        doc.listener = model.onDidChangeContent(() => updateTab(path, { dirty: model.getAlternativeVersionId() !== doc.savedVersion }));
        documents.current.set(path, doc);
        setTabs(current => [...current, { kind: "file", id: path, title: path.split("/").pop()!, dirty: false, saving: false }]);
      })();
      opening.current.set(path, request);
    }
    try { await request; if (alive.current && sequence.current === selection && documents.current.has(path)) { activate(path); reveal(target); } }
    catch (error) { if (alive.current) setMessage(String(error)); }
    finally { opening.current.delete(path); if (alive.current && sequence.current === selection) setLoading(false); }
  }
  async function openInTab(path: string, before: string | null) {
    await open(path);
    if (!alive.current) return;
    reorderTab(path, before);
  }
  function reorderTab(path: string, before: string | null) {
    if ((!documents.current.has(path) && !mediaTabs.current.has(path)) || before === path) return;
    setTabs(current => moveTabBefore(current, path, before));
  }
  async function save(path = activeRef.current): Promise<boolean> {
    const doc = path ? documents.current.get(path) : undefined;
    if (!doc || !path) return true;
    if (doc.saving) return false;
    if (doc.model.getAlternativeVersionId() === doc.savedVersion) return true;
    doc.saving = true; updateTab(path, { saving: true }); setMessage("");
    try {
      if (readPreferences().formatOnSave) {
        const before = doc.model.getVersionId();
        const { canFormat, formatDocument } = await import("../services/formatting");
        if (await canFormat(path)) {
          if (doc.model.isDisposed() || doc.model.getVersionId() !== before) return false;
          const original = doc.model.getValue();
          const formatted = await formatDocument(workspace, path, original);
          if (doc.model.isDisposed() || doc.model.getVersionId() !== before) return false;
          if (formatted !== original) {
            doc.model.pushStackElement();
            doc.model.pushEditOperations([], [{ range: doc.model.getFullModelRange(), text: formatted }], () => null);
            doc.model.pushStackElement();
          }
        }
      }
      if (doc.model.isDisposed() || documents.current.get(path) !== doc) return false;
      const version = doc.model.getAlternativeVersionId();
      doc.revision = await saveFile(workspace, path, doc.model.getValue(undefined, true), doc.revision);
      doc.savedVersion = version;
      const dirty = doc.model.getAlternativeVersionId() !== version;
      if (alive.current) { updateTab(path, { dirty }); setMessage(`Saved ${path}`); }
      return !dirty;
    } catch (error) { if (alive.current) setMessage(String(error)); return false; }
    finally { doc.saving = false; if (alive.current) updateTab(path, { saving: false }); }
  }
  function close(path: string) {
    const doc = documents.current.get(path); if ((!doc && !mediaTabs.current.has(path)) || doc?.saving) return;
    sequence.current++; setLoading(false);
    const remaining = tabs.filter(tab => tab.id !== path);
    if (activeRef.current === path) activate(remaining[Math.max(0, tabs.findIndex(tab => tab.id === path) - 1)]?.id ?? null);
    documents.current.delete(path); mediaTabs.current.delete(path); doc?.listener.dispose(); doc?.model.dispose(); setTabs(remaining);
  }
  function closeUnder(paths: string[]) {
    sequence.current++;
    setLoading(false);
    const matches = (id: string) => paths.some(path => id === path || id.startsWith(`${path}/`));
    const remaining = tabs.filter(tab => !matches(tab.id));
    if (activeRef.current && matches(activeRef.current)) activate(remaining[0]?.id ?? null);
    for (const id of mediaTabs.current) { if (matches(id)) mediaTabs.current.delete(id); }
    for (const [id, doc] of documents.current) {
      if (matches(id)) { documents.current.delete(id); doc.listener.dispose(); doc.model.dispose(); }
    }
    setTabs(remaining);
  }
  const searchSnapshot = useCallback((path: string) => {
    const doc = documents.current.get(path);
    return doc ? { content: doc.model.getValue(), revision: `model:${doc.model.id}:${doc.model.getVersionId()}` } : null;
  }, []);
  async function replaceSearch(file: SearchFile, matches: SearchMatch[]) {
    const doc = documents.current.get(file.path);
    if (doc) {
      if (doc.saving || file.revision !== `model:${doc.model.id}:${doc.model.getVersionId()}`) throw new Error(`${file.path} changed. Refresh the search before replacing.`);
      doc.model.pushStackElement();
      doc.model.pushEditOperations([], matches.map(match => {
        const start = doc.model.getPositionAt(match.start), end = doc.model.getPositionAt(match.end);
        return { range: new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column), text: match.replacement };
      }), () => null);
      doc.model.pushStackElement();
      return;
    }
    const snapshot = await readFile(workspace, file.path);
    if (!alive.current || documents.current.has(file.path) || opening.current.has(file.path) || snapshot.revision !== file.revision) throw new Error(`${file.path} changed. Refresh the search before replacing.`);
    await saveFile(workspace, file.path, applySearchEdits(snapshot.content, matches), snapshot.revision);
  }
  async function reloadCleanDocuments() {
    const closed: string[] = [];
    for (const [path, doc] of documents.current) {
      if (doc.saving || doc.model.getAlternativeVersionId() !== doc.savedVersion) continue;
      const version = doc.model.getVersionId();
      try {
        const file = await readFile(workspace, path);
        if (!alive.current || documents.current.get(path) !== doc || doc.model.getVersionId() !== version) continue;
        const view = activeRef.current === path ? editor.current?.saveViewState() : null;
        if (doc.model.getValue() !== file.content) doc.model.setValue(file.content);
        doc.revision = file.revision;
        doc.savedVersion = doc.model.getAlternativeVersionId();
        updateTab(path, { dirty: false });
        if (view) editor.current?.restoreViewState(view);
      } catch {
        if (!alive.current || documents.current.get(path) !== doc || doc.model.getVersionId() !== version) continue;
        closed.push(path);
        if (activeRef.current === path) activate(null);
        documents.current.delete(path); doc.listener.dispose(); doc.model.dispose();
      }
    }
    if (alive.current && closed.length) {
      setTabs(current => current.filter(tab => !closed.includes(tab.id)));
      if (!activeRef.current) activate(documents.current.keys().next().value ?? null);
      setMessage(`Closed files no longer available after the Git update: ${closed.join(", ")}`);
    }
  }
  const waitForReads = () => Promise.allSettled([...opening.current.values()]);
  const setReadOnly = (value: boolean) => editor.current?.updateOptions({ readOnly: value });
  const dirtyPaths = () => [...documents.current].filter(([, doc]) => doc.model.getAlternativeVersionId() !== doc.savedVersion).map(([path]) => path);
  return { editorRef: editor, restored, model: active ? documents.current.get(active)?.model ?? null : null, media: active && mediaTabs.current.has(active) ? active : null, reloadCleanDocuments, searchSnapshot, replaceSearch, closeUnder, waitForReads, setReadOnly, host, tabs, active, activate, open, openInTab, reorderTab, save, close, dirtyPaths, loading, message, setMessage, cursor, language: active ? documents.current.get(active)?.model.getLanguageId() ?? "plaintext" : "" };
}
