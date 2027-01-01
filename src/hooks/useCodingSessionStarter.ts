import { useImperativeHandle, type Ref } from "react";
import { providerName } from "../services/chat/codingThreads";
import { loadHarnessModels, resolveModelSelection } from "../services/chat/models";
import { codingInstructions, codingMode, defaultCodingModel, withFullAccess } from "../services/settings/agent";
import { readPreferences } from "../services/settings/preferences";
import type { StartCodingSession } from "../services/researchAI/codingSession";
import type { useAgentSession } from "./useAgentSession";

/** Lets Research AI send a message to a new coding chat. It gets the model and the permissions of any new chat. */
export function useCodingSessionStarter(starter: Ref<StartCodingSession> | undefined, agent: ReturnType<typeof useAgentSession>, hasUnsavedFiles: () => boolean) {
  useImperativeHandle(starter, () => async (prompt, requested, signal) => {
    if (hasUnsavedFiles()) throw new Error("The user has unsaved files. Ask them to save the files first, so that the Coding Agent works with the current project.");
    const preferences = readPreferences();
    const { models } = await loadHarnessModels();
    const choice = requested ? { ...preferences, provider: requested === "claude" ? "Claude Code" : "Codex" } : preferences;
    const candidates = requested ? models.filter(model => model.provider === requested) : models;
    const { model, effort } = resolveModelSelection(candidates, defaultCodingModel(candidates, choice), preferences.effort);
    if (!model) throw new Error(`${requested ? providerName(requested) : "The Coding Agent"} is not connected. The user can connect it in Profile.`);
    const { provider } = model;
    const id = await agent.start(prompt, {
      model: model.id, effort, codingInstructions: codingInstructions(preferences),
      mode: withFullAccess(provider, codingMode(provider, preferences), agent.access.grants[provider], preferences),
    }, provider, signal);
    return { provider, id };
  });
}
