import { invoke, isTauri } from "@tauri-apps/api/core";
import { providerAccounts } from "../providerAccounts";
export type HarnessModel = { id: string; supportsFastMode?: boolean; resolvedModel?: string | null; provider: "codex" | "claude"; name: string; description: string; isDefault: boolean; efforts: string[]; defaultEffort: string | null };
export type ModelCatalog = { models: HarnessModel[]; errors: string[]; connections?: Partial<Record<HarnessModel["provider"], boolean>> };
export const modelKey = (model: HarnessModel) => `${model.provider}:${model.id}`;
type Provider = HarnessModel["provider"];
export type FastModeChoices = Partial<Record<Provider, boolean>>;
export function usesFastMode(model: HarnessModel | undefined, choices: FastModeChoices) {
  return model?.supportsFastMode === true && choices[model.provider] === true;
}
// The native side keeps the lists for all windows. A cleared one is read again at the next lookup.
const cleared = new Set<Provider>();
// Some Claude catalogs label an alias just "Opus" even when they report its version.
function claudeName({ name, resolvedModel }: HarnessModel) {
  const match = /^claude-(opus|sonnet|haiku|fable)-(\d+)-(\d{1,2})(?:-\d{8})?$/.exec(resolvedModel ?? "");
  return match && name.toLowerCase() === match[1] ? `${name} ${match[2]}.${match[3]}` : name;
}
// Older adapters listed Claude aliases even without credentials. Only accept
// the checked catalog and restore the original SDK ID before using a model.
export function availableModels(models: HarnessModel[]) {
  return models.flatMap(model => {
    if (model.provider !== "claude") return [model];
    const prefix = "claude:";
    if (!model.id.startsWith(prefix) || model.id.length === prefix.length) return [];
    return [{ ...model, id: model.id.slice(prefix.length), name: claudeName(model) }];
  });
}
// A list may exist while signed out, so the account comes first. When it changes, every
// view loads its models again.
async function loadProviderModels(provider: Provider, again: boolean): Promise<ModelCatalog> {
  let connected: boolean | undefined;
  try {
    connected = (await providerAccounts[provider].refresh(again)).connected === true;
    if (!connected) return { models: [], errors: [], connections: { [provider]: false } };
    const models = await invoke<HarnessModel[]>(`${provider}_models`, { again: cleared.delete(provider) || again });
    return { models: availableModels(models), errors: [], connections: { [provider]: true } };
  } catch {
    return { models: [], errors: [`Couldn’t load ${provider === "codex" ? "ChatGPT" : "Claude"} models. Try again.`],
      connections: connected === undefined ? {} : { [provider]: connected } };
  }
}
export function loadHarnessModels(provider?: Provider, again = false): Promise<ModelCatalog> {
  if (!isTauri()) return Promise.resolve({ models: [], errors: ["Model discovery is available in the desktop app."] });
  const providers: Provider[] = provider ? [provider] : ["codex", "claude"];
  return Promise.all(providers.map(owner => loadProviderModels(owner, again))).then(catalogs => ({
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
  cleared.add("codex").add("claude");
}
