import { contextPrompt, visiblePrompt } from "./codeContext.ts";
import { commandPresentation } from "./activity.ts";
import type { AgentItem, Attachment } from "./native";
import { messageTimestamp } from "./messageTime.ts";
import { researchSources } from "../researchAI/evidence.ts";
export function codexInput(text: string, attachments: Attachment[]) {
  text = contextPrompt(text, attachments, "codex");
  return [
    ...(text.trim() ? [{ type: "text", text, text_elements: [] }] : []),
    ...attachments.filter(file => !file.selection && !file.reference && !file.context).map(file => file.url ? { type: "image", url: file.url } : { type: "mention", name: file.name, path: file.path }),
  ];
}
// A failed regional edit and the mesh inspections around it are one selection
// check. Keep successful writes and unrelated canvas reads as separate actions.
function modelSelectionKey(item: Record<string, any>) {
  const args = item.arguments;
  if (!args?.designId) return;
  let layer;
  if (item.tool === "design_read_canvas" && (args.meshOffset !== undefined || args.meshRegions)) {
    layer = args.nodeId;
  } else if (item.tool === "design_edit_layers"
    && item.contentItems?.some((part: { text?: string }) => /No mesh, vertices or faces matched|Region minimums must precede maximums|"measuredOnly":true/.test(part.text ?? ""))
    && args.edits?.length === 1 && !args.insertions?.length && !args.groups?.length
    && Array.isArray(args.edits[0]?.patch?.model3d?.edits)
    && args.edits[0].patch.model3d.edits.some((edit: { region?: unknown }) => edit?.region)) {
    layer = args.edits[0].id;
  }
  if (layer) return JSON.stringify(["model-selection", args.designId, layer]);
}

export function codexItem(item: Record<string, any>): AgentItem | null {
  const id = item.id;
  const timestamp = messageTimestamp(item.startedAtMs ?? item.completedAtMs);
  if (!id) return null;
  // Older Codex threads deliver results of newer Build tools over MCP. Keep
  // screenshots out of the activity text, just as for a dynamic tool call.
  if (item.type === "mcpToolCall" && item.server === "oneminute_preview" && /^(?:build_(?:browser|device|thread_read)$|research_)/.test(item.tool)) {
    return codexItem({ ...item, type: "dynamicToolCall", success: !item.error && !item.result?.isError,
      contentItems: item.error ? [{ text: item.error.message }] : item.result?.content });
  }
  switch (item.type) {
    case "userMessage": {
      const content = item.content ?? [];
      // Submitted UserInput uses `url`; native message/history content uses
      // `image_url` (or `imageUrl` in camel-cased protocol versions).
      const imageUrl = (part: any): string | undefined => {
        if (part.type !== "image" && part.type !== "input_image") return undefined;
        const url = part.image_url ?? part.imageUrl ?? part.url;
        return typeof url === "string" && url.length ? url : undefined;
      };
      const images = content.flatMap((part: any, index: number) => {
        const url = imageUrl(part);
        return url ? [{ url, name: `Attached image ${index + 1}` }] : [];
      });
      const raw = content.map((part: any) => part.text ?? (part.type === "mention" || imageUrl(part) ? "" : "[Image]")).filter(Boolean).join("\n");
      const prompt = visiblePrompt(raw);
      const mentions = content.filter((part: any) => part.type === "mention").map((part: any) => `@${part.name}`);
      const text = prompt !== raw ? prompt : [mentions.join(" "), prompt].filter(Boolean).join("\n");
      return { id, timestamp, clientId: item.clientId ?? item.client_id ?? undefined, delivery: "sent", kind: "user", images: images.length ? images : undefined, text };
    }
    case "agentMessage": return { id, timestamp, kind: "assistant", text: item.text ?? "", phase: item.phase };
    case "imageView": return {
      id, timestamp, kind: "activity", activity: "image", paths: typeof item.path === "string" ? [item.path] : [],
      text: item.error?.message ?? (typeof item.error === "string" ? item.error : ""),
      status: item.error ? "failed" : item.status,
    };
    case "reasoning": return { id, kind: "activity", activity: "thinking", status: item.status, text: (item.summary ?? []).join("\n") };
    case "plan": return { id, timestamp, kind: "assistant", title: "Plan", text: item.text ?? "" };
    case "commandExecution": return { id, kind: "activity", ...commandPresentation(item.commandActions ?? []), text: item.aggregatedOutput ?? "", status: item.status, ...(typeof item.exitCode === "number" && { exitCode: item.exitCode }), detail: [item.command, item.cwd].filter(Boolean).join("\n") };
    case "fileChange": return { id, kind: "activity", activity: "edit", title: "File changes", text: "", status: item.status, changes: (item.changes ?? []).map((change: any) => ({ path: change.path, diff: change.diff ?? "" })) };
    case "webSearch": return {
      id, kind: "activity", activity: "search", toolKey: `web:${item.action?.type ?? "search"}`,
      title: item.action?.type === "openPage" ? "Reading web source" : item.action?.type === "findInPage" ? "Checking web source" : "Searching the web",
      detail: [item.query, item.action?.query, ...(item.action?.queries ?? []), item.action?.url, item.action?.pattern]
        .filter((value, index, values) => value && values.indexOf(value) === index).join("\n"),
      text: item.results ? JSON.stringify(item.results, null, 2) : "", status: item.status, sources: researchSources(item), webSearch: true,
    };
    case "researchToolCall": return {
      id, timestamp, kind: "activity", activity: "tool", toolKey: `research:${item.tool}`,
      detail: typeof item.input === "string" ? item.input : JSON.stringify(item.input, null, 2),
      title: item.tool === "exec" ? "Research tool execution" : item.tool || "Research tool",
      text: item.output ?? "", status: item.status,
    };
    case "contextCompaction": return { id, kind: "activity", activity: "compaction", title: "Summarizing earlier context", text: "", status: item.status };
    case "dynamicToolCall": {
      const titles: Record<string, string> = { build_device: "Build device · " + (item.arguments?.action ?? "test"), build_browser: "Build browser · " + (item.arguments?.action ?? "preview"), build_thread_read: "Reading earlier messages", design_read_canvas: "Read canvas", design_edit_layers: "Edit layers", design_choose_3d_asset: "Choosing how to create a 3D asset", research_youtube_transcript: "Reading YouTube transcript", research_find_evidence: "Checking saved research", research_save_evidence: "Saving research evidence", research_list_artifacts: "Finding research artifacts", research_read_artifact: "Reading research artifact", research_read_project_file: "Reading project knowledge", research_create_board: "Creating research board", research_start_coding_session: "Starting coding session", research_edit_document: "Updating Document", research_edit_canvas: "Updating Canvas", research_import_image: "Adding image to Canvas" };
      const modelSelection = modelSelectionKey(item);
      return {
        id, kind: "activity", activity: item.tool === "design_choose_3d_asset" ? "model" : "tool",
        toolKey: `dynamic:${item.tool}`, modelSelection,
        title: modelSelection && item.tool === "design_read_canvas" ? "Inspect 3D model" : titles[item.tool] ?? item.tool,
        detail: JSON.stringify(item.arguments, null, 2),
        text: (item.contentItems ?? []).map((part: any) => part.text).filter(Boolean).join("\n"),
        status: item.success === false ? "failed" : item.status, sources: researchSources(item),
      };
    }
    default: return {
      id, kind: "activity", activity: "tool", title: item.tool ?? item.type,
      toolKey: JSON.stringify([item.type, item.server, item.tool]),
      text: JSON.stringify(item.error ?? item.result, null, 2) ?? item.query ?? "",
      status: item.error ? "failed" : item.status, detail: JSON.stringify(item.arguments, null, 2),
    };
  }
}

export function codexTurnItems(turn: Record<string, any>): AgentItem[] {
  return (turn.items ?? []).map((raw: Record<string, any>) => {
    const item = codexItem(raw);
    return item && { ...item, turnId: turn.id, timestamp: item.timestamp ?? messageTimestamp(typeof turn.startedAt === "number" ? turn.startedAt * 1000 : undefined) };
  }).filter((item: AgentItem | null): item is AgentItem => !!item);
}
