import { isClaudePrompt } from "./claudePrompt.ts";
import { contextPrompt, visiblePrompt } from "./codeContext.ts";
import { codexItem } from "./codex.ts";
import { fileName, toolPresentation } from "./activity.ts";
import { upsertItem, type AgentItem, type Attachment } from "./native.ts";
import { messageTimestamp } from "./messageTime.ts";
export function claudeContent(text: string, attachments: Attachment[]) {
  const message = contextPrompt(text, attachments, "claude");
  return [...(message.trim() ? [{ type: "text", text: message }] : []),
    ...attachments.filter(file => file.url).map(file => {
      const [header, data] = file.url!.split(",");
      return { type: "image", source: { type: "base64", media_type: header.slice(5).split(";")[0], data } };
    })];
}
export function claudeMessage(items: AgentItem[], message: Record<string, any>): AgentItem[] {
  const content = message.message?.content;
  const user = isClaudePrompt(message);
  // Runtime notes may carry tool results. Only suppress their chat text.
  if (typeof content === "string" && message.type === "user" && !user) return items;
  const turnId = (user ? message.uuid : message.user_message_uuid) ?? message.turnId ?? [...items].reverse().find(item => item.kind === "user")?.turnId;
  const metadata = { messageId: message.uuid, turnId, timestamp: messageTimestamp(message.timestamp) };
  if (typeof content === "string") return upsertItem(items, { ...metadata, id: message.uuid, kind: message.type === "user" ? "user" : "assistant", text: message.type === "user" ? visiblePrompt(content) : content });
  if (!Array.isArray(content)) return items;
  let next = items;
  if (user) {
    const text = content.filter(block => block.type === "text").map(block => block.text).join("\n");
    const images = content.flatMap((block, index) => {
      if (block.type !== "image") return [];
      const source = block.source;
      const url = source?.type === "base64" ? `data:${source.media_type};base64,${source.data}` : source?.type === "url" ? source.url : undefined;
      return typeof url === "string" ? [{ url, name: `Attached image ${index + 1}` }] : [];
    });
    if (text || images.length) next = upsertItem(next, { ...metadata, id: message.uuid, clientId: message.uuid, kind: "user", text: visiblePrompt(text), images: images.length ? images : undefined, delivery: "sent" });
  }
  content.forEach((block, index) => {
    const id = `${message.uuid}:${index}`;
    if (block.type === "text" && message.type !== "user") next = upsertItem(next, { ...metadata, id, kind: message.type === "user" ? "user" : "assistant", text: block.text });
    else if (block.type === "tool_use") {
      const name = block.name.replace(/^mcp__build__/, "");
      const shared = block.name.startsWith("mcp__build__") ? codexItem({ id: block.id, type: "dynamicToolCall", tool: name, arguments: block.input, status: "running" }) : null;
      const web = ["WebSearch", "WebFetch"].includes(name);
      next = upsertItem(next, { ...metadata, id: block.id, kind: "activity", ...toolPresentation(name, block.input), text: "", detail: JSON.stringify(block.input, null, 2), status: "running", ...shared,
        ...(web ? { activity: "search", webSearch: true, toolKey: `web:${name}`, title: name === "WebSearch" ? "Searching the web" : "Reading web source" } : {}) });
    } else if (block.type === "tool_result") {
      const previous = next.find(item => item.id === block.tool_use_id);
      const contentItems = typeof block.content === "string" ? [{ type: "inputText", text: block.content }] : (block.content ?? []).filter((part: any) => part.type === "text").map((part: any) => ({ type: "inputText", text: part.text }));
      let shared = null;
      if (previous?.toolKey?.startsWith("dynamic:")) {
        let args;
        try { args = JSON.parse(previous.detail ?? "{}"); } catch { args = {}; }
        shared = codexItem({ id: block.tool_use_id, type: "dynamicToolCall", tool: previous.toolKey.slice(8), arguments: args, contentItems, success: !block.is_error, status: "completed" });
      }
      const path = previous?.activity === "read" && previous.paths?.[0];
      const source = path && !block.is_error && Array.isArray(block.content)
        ? block.content.find((part: any) => part.type === "image" && part.source?.type === "base64")?.source : undefined;
      const image = path && /^image\/(png|jpeg|gif|webp)$/.test(source?.media_type) && typeof source.data === "string"
        ? { activity: "image" as const, detail: undefined, images: [{ name: fileName(path), url: `data:${source.media_type};base64,${source.data}` }] } : undefined;
      next = upsertItem(next, { ...previous, id: block.tool_use_id, kind: "activity", title: previous?.title ?? "Tool result", status: block.is_error ? "failed" : "completed", text: contentItems.map((part: any) => part.text).join("\n"), ...shared, ...image });
    }
  });
  return next;
}
