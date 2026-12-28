import { invoke, isTauri } from "@tauri-apps/api/core";
export type HarnessModel = { id: string; supportsFastMode?: boolean; resolvedModel?: string | null; provider: "codex" | "claude"; name: string; description: string; isDefault: boolean; efforts: string[]; defaultEffort: string | null };
export type ModelCatalog = { models: HarnessModel[]; errors: string[]; connections?: Partial<Record<HarnessModel["provider"], boolean>> };
export const modelKey = (model: HarnessModel) => `${model.provider}:${model.id}`;
type Provider = HarnessModel["provider"];
export type FastModeChoices = Partial<Record<Provider, boolean>>;
export function usesFastMode(model: HarnessModel | undefined, choices: FastModeChoices) {
  return model?.supportsFastMode === true && choices[model.provider] === true;
}
const pending = new Map<Provider, Promise<ModelCatalog>>();
const cached = new Map<Provider, { at: number; account: string; value: ModelCatalog }>();
let generation = 0;
// Older adapters listed Claude aliases even without credentials. Only accept
// the checked catalog and restore the original SDK ID before using a model.
export function availableModels(models: HarnessModel[]) {
  return models.flatMap(model => {
    if (model.provider !== "claude") return [model];
    const prefix = "claude:";
    if (!model.id.startsWith(prefix) || model.id.length === prefix.length) return [];
    return [{ ...model, id: model.id.slice(prefix.length) }];
  });
}
function loadProviderModels(provider: Provider): Promise<ModelCatalog> {
  const running = pending.get(provider);
  if (running) return running;
  const version = generation;
  // Native model lists may exist while signed out. Authentication is checked
  // before reading even a cached catalog; a list alone is not authorization.
  const request = (async (): Promise<ModelCatalog> => {
    let connected: boolean | undefined;
    try {
      const account = await invoke<{ connected: boolean }>(`${provider}_auth_status`);
      if (version !== generation) return loadProviderModels(provider);
      connected = account.connected === true;
      if (!connected) return { models: [], errors: [], connections: { [provider]: false } };
      const identity = JSON.stringify(account);
      const saved = cached.get(provider);
      if (saved && saved.account === identity && Date.now() - saved.at < 60_000) return saved.value;
      const models = await invoke<HarnessModel[]>(`${provider}_models`);
      const value = { models: availableModels(models), errors: [], connections: { [provider]: true } };
      if (version === generation) cached.set(provider, { at: Date.now(), account: identity, value });
      return value;
    } catch {
      return { models: [], errors: [`Couldn’t load ${provider === "codex" ? "ChatGPT" : "Claude"} models. Try again.`],
        connections: connected === undefined ? {} : { [provider]: connected } };
    }
  })().then(value => version === generation ? value : loadProviderModels(provider))
    .finally(() => { if (pending.get(provider) === request) pending.delete(provider); });
  pending.set(provider, request);
  return request;
}
export function loadHarnessModels(provider?: Provider): Promise<ModelCatalog> {
  if (!isTauri()) return Promise.resolve({ models: [], errors: ["Model discovery is available in the desktop app."] });
  const providers: Provider[] = provider ? [provider] : ["codex", "claude"];
  return Promise.all(providers.map(loadProviderModels)).then(catalogs => ({
    connections: Object.assign({}, ...catalogs.map(catalog => catalog.connections)),
    models: catalogs.flatMap(catalog => catalog.models), errors: catalogs.flatMap(catalog => catalog.errors),
  }));
}
function effortLabel(value: string) {
  switch (value.toLowerCase()) {
    case "xhigh": return "Extra High";
    case "max": return "Maximum";
    case "none": return "Off";
    default: return value.replace(/[-_]+/g, " ").replace(/\b[a-z]/g, letter => letter.toUpperCase());
  }
}

export function resolveModelSelection(models: HarnessModel[], key: string, effort: string) {
  const model = models.find(item => modelKey(item) === key) ?? models.find(item => item.isDefault) ?? models[0];
  const supported = new Set(model?.efforts.filter(value => value.trim()));
  const fallback = model?.defaultEffort && supported.has(model.defaultEffort) ? model.defaultEffort : "";
  const effortOptions = Array.from(supported, value => ({ value, label: effortLabel(value) }));
  return { model, effortOptions, effort: supported.has(effort) ? effort : fallback || effortOptions[0]?.value || "" };
}

export function clearModelCache() {
  generation++;
  pending.clear();
  cached.clear();
}
