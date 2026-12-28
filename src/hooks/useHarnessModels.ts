import { defaultCodingModel } from "../services/settings/agent";
import { usePreference } from "./usePreferences";
import { readPreferences } from "../services/settings/preferences";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadHarnessModels, modelKey, resolveModelSelection, type HarnessModel, type ModelCatalog } from "../services/chat/models";
export function useHarnessModels(visible: boolean, provider?: HarnessModel["provider"]) {
  const [catalog, setCatalog] = useState<ModelCatalog>({ models: [], errors: [] });
  const [loading, setLoading] = useState(false);
  const [key, setKey] = useState("");
  const effort = usePreference("effort");
  const mounted = useRef(false);
  const request = useRef(0);
  const providerSelections = useRef(new Map<HarnessModel["provider"], string>());
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const refresh = useCallback(() => {
    if (!visible) return;
    const version = ++request.current;
    setLoading(true);
    void loadHarnessModels(provider).then(value => { if (mounted.current && version === request.current) setCatalog(value); }).finally(() => { if (mounted.current && version === request.current) setLoading(false); });
  }, [visible, provider]);
  useEffect(() => {
    if (!visible) return;
    refresh();
    window.addEventListener("focus", refresh);
    return () => { request.current++; window.removeEventListener("focus", refresh); };
  }, [visible, refresh]);
  useEffect(() => {
    const changed = () => {
      request.current++;
      setCatalog({ models: [], errors: [] });
      refresh();
    };
    window.addEventListener("build-agent-auth-changed", changed);
    return () => window.removeEventListener("build-agent-auth-changed", changed);
  }, [refresh]);
  const models = provider ? catalog.models.filter(model => model.provider === provider) : catalog.models;
  const preferences = !provider && !key ? readPreferences() : undefined;
  // A transient catalog failure must not route an open conversation to another provider.
  const selectedProvider = key.startsWith("claude:") ? "claude" : key.startsWith("codex:") ? "codex" : provider;
  const candidates = selectedProvider ? models.filter(model => model.provider === selectedProvider) : models;
  const selected = resolveModelSelection(candidates, preferences ? defaultCodingModel(models, preferences) : key, effort);
  function resetDefaults() {
    const values = readPreferences();
    const next = resolveModelSelection(models, defaultCodingModel(models, values), values.effort);
    setKey(next.model ? modelKey(next.model) : "");
    return next.model?.provider;
  }
  function selectProvider(next: HarnessModel["provider"]) {
    const saved = providerSelections.current.get(next);
    const selection = resolveModelSelection(models.filter(model => model.provider === next), saved ?? "", effort);
    setKey(selection.model ? modelKey(selection.model) : `${next}:`);
    return selection;
  }
  useEffect(() => {
    if (selected.model) {
      const selectedKey = modelKey(selected.model);
      // Keep a choice made after this render.
      setKey(current => current === key ? selectedKey : current);
      providerSelections.current.set(selected.model.provider, selectedKey);
    }
  }, [selected.model]);
  return { ...catalog, selectProvider, resetDefaults, models, loading, selectedProvider, ...selected, selectModel: setKey, refresh };
}
