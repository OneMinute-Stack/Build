import { excludedPath, indexExclusions } from "./settings/preferences";
import { invoke } from "@tauri-apps/api/core";
import { monaco } from "./monaco";
import { listDirectory, readFile } from "./workspace";
import { importedModules, importCandidates, type LanguageConfig } from "./importResolution";
import * as ts from "monaco-editor/languages/features/typescript/register.js";

const defaults = [ts.typescriptDefaults, ts.javascriptDefaults];
export function createEditorIntelligence(workspace: string, exclusions = "") {
  const excluded = indexExclusions(exclusions);
  let disposed = false;
  let bytes = 0;
  const sources = new Map<string, string>();
  const libraries = new Map<string, monaco.IDisposable[]>();
  const versions = new Map<string, number>();
  const directories = new Map<string, Promise<Set<string>>>();
  const uri = (path: string) => monaco.Uri.from({ scheme: "workspace", path: `/${path}` });
  const configuration = invoke<LanguageConfig>("workspace_language_config", { workspace }).then(config => {
    if (!disposed) for (const settings of defaults) settings.setCompilerOptions({
      allowJs: true, allowNonTsExtensions: true, allowSyntheticDefaultImports: true,
      target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.NodeJs, jsx: ts.JsxEmit.ReactJSX,
      baseUrl: "workspace:/", paths: { ...(config.baseUrl ? { '*': [`${config.baseUrl}/*`] } : {}), ...config.paths },
    });
    return config;
  });
  async function exists(path: string) {
    if (excludedPath(path, excluded)) return false;
    if (monaco.editor.getModel(uri(path))) return true;
    const parent = path.split('/').slice(0, -1).join('/');
    if (!directories.has(parent)) directories.set(parent, listDirectory(workspace, parent).then(entries => new Set(entries.filter(e => !e.directory).map(e => e.path))).catch(() => new Set()));
    return (await directories.get(parent))!.has(path);
  }
  async function resolveImport(from: string, specifier: string) {
    const config = await configuration;
    for (const path of importCandidates(from, specifier, config)) {
      if (disposed) return;
      if (await exists(path)) return path;
    }
  }
  async function load(path: string): Promise<string | undefined> {
    const open = monaco.editor.getModel(uri(path));
    if (open) return open.getValue();
    if (sources.has(path)) return sources.get(path);
    if (sources.size >= 100 || bytes >= 4 * 1024 * 1024 || disposed) return;
    try {
      const { content } = await readFile(workspace, path);
      if (sources.has(path)) return sources.get(path);
      if (disposed || sources.size >= 100 || bytes + content.length > 4 * 1024 * 1024) return;
      sources.set(path, content); bytes += content.length;
      libraries.set(path, defaults.map(settings => settings.addExtraLib(content, uri(path).toString())));
      return content;
    } catch { return; }
  }
  async function prepare(model: monaco.editor.ITextModel, token: monaco.CancellationToken) {
    const config = await configuration;
    if (disposed || token.isCancellationRequested || model.isDisposed()) throw new Error("Request cancelled");
    if (versions.get(model.uri.path) !== model.getVersionId()) {
      directories.clear();
      versions.set(model.uri.path, model.getVersionId());
    }
    const pending = [{ path: model.uri.path.slice(1), content: model.getValue() }];
    const visited = new Set<string>();
    while (pending.length && visited.size < 100 && !disposed && !token.isCancellationRequested) {
      const file = pending.shift()!;
      if (visited.has(file.path) || excludedPath(file.path, excluded)) continue;
      visited.add(file.path);
      for (const specifier of importedModules(file.content)) {
        for (const path of importCandidates(file.path, specifier, config)) {
          if (!await exists(path)) continue;
          const content = await load(path);
          if (content !== undefined && !visited.has(path)) pending.push({ path, content });
          break;
        }
      }
    }
    if (disposed || token.isCancellationRequested || model.isDisposed()) throw new Error("Request cancelled");
    const getWorker = model.getLanguageId() === "javascript" ? ts.getJavaScriptWorker : ts.getTypeScriptWorker;
    return (await getWorker())(...monaco.editor.getModels().filter(m => m.uri.scheme === "workspace").map(m => m.uri));
  }
  function range(path: string, start: number, length: number) {
    const model = monaco.editor.getModel(uri(path));
    if (model) return monaco.Range.fromPositions(model.getPositionAt(start), model.getPositionAt(start + length));
    const content = sources.get(path);
    if (content === undefined) return;
    const position = (offset: number) => {
      const lines = content.slice(0, offset).split('\n');
      return { lineNumber: lines.length, column: lines[lines.length - 1].length + 1 };
    };
    return monaco.Range.fromPositions(position(start), position(start + length));
  }
  const closing = monaco.editor.onWillDisposeModel(model => {
    if (model.uri.scheme !== "workspace") return;
    const path = model.uri.path.slice(1);
    bytes -= sources.get(path)?.length ?? 0;
    sources.delete(path);
    for (const library of libraries.get(path) ?? []) library.dispose();
    libraries.delete(path);
    versions.delete(model.uri.path);
    directories.clear();
  });
  return { prepare, range, resolveImport, dispose() { disposed = true; closing.dispose(); for (const list of libraries.values()) for (const library of list) library.dispose(); sources.clear(); directories.clear(); versions.clear(); } };
}
