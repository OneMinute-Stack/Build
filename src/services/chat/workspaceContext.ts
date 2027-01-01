import type { BrowserTab } from "../browser";
import type { DesignDocument } from "../designs/model";
import type { ResearchBoard } from "../research";
import { sessionAge } from "./sessionAge.ts";
import type { Attachment, Conversation } from "./native";

export const categories = ["Research", "Designs", "Browser", "Devices", "Skills", "Context"] as const;
export type Category = typeof categories[number];
export type ContextSources = {
  Research: ResearchBoard[];
  Designs: DesignDocument[];
  loadDesigns?: () => void;
  Browser: BrowserTab[];
  Devices?: { id: string; name: string; detail: string }[];
  Skills?: { id: string; name: string }[];
  // Earlier coding chats. The Coding Agent and Research AI offer them.
  Context?: ChatSource[];
};
export type ChatSource = { id: string; name: string; token: string; fullName: string; detail: string };
export type ContextReference = { category: Category; id: string; url?: string; title?: string };
export type ContextOption = { category: Category; label: string; token?: string; detail?: string; reference?: ContextReference };

function slug(name: string) {
  return name.trim().replace(/[^\p{L}\p{M}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "Untitled";
}

// A chat's title is often its whole first message. Keep the first few words.
export function shortName(title: string) {
  const text = title.replace(/(^|\s)@\S+/g, " ").replace(/\s+/g, " ").trim() || title.trim();
  const letters = Array.from(text);
  if (letters.length <= 40) return text;
  const cut = letters.slice(0, 41).join(""), space = cut.lastIndexOf(" ");
  return (space > 20 ? cut.slice(0, space) : letters.slice(0, 40).join("")).replace(/[\s,.;:–—-]+$/, "") + "…";
}

export function chatSources(chats: Conversation[]): ChatSource[] {
  const named = chats.map(chat => ({ chat, name: shortName(chat.title) }));
  const uses = new Map<string, number>();
  for (const { name } of named) uses.set(slug(name), (uses.get(slug(name)) ?? 0) + 1);
  return named.map(({ chat, name }) => ({
    id: chat.provider + ":" + chat.id, name, fullName: chat.title,
    // The list reorders as chats are used, so a number would not keep pointing at the same one.
    token: slug(name) + (uses.get(slug(name))! > 1 ? "_" + slug(chat.id.slice(-4)) : ""),
    detail: [chat.mixed ? "Claude & Codex" : chat.provider === "claude" ? "Claude" : "Codex", sessionAge(chat.updated)].filter(Boolean).join(" · "),
  }));
}

export function mentionAt(text: string, caret: number) {
  const match = /(?:^|[\s([{])@([^\s@]*)$/u.exec(text.slice(0, caret));
  if (!match) return;
  const [prefix, query, extra] = match[1].split("/");
  const category = categories.find(value => value.toLowerCase() === prefix.toLowerCase());
  if (extra !== undefined || (query !== undefined && !category)) return;
  return { start: caret - match[1].length - 1, end: caret, category: query === undefined ? undefined : category, query: query ?? prefix };
}

export function contextOptions(sources: Partial<ContextSources>, category: Category | undefined, query: string): ContextOption[] {
  const search = query.toLowerCase();
  if (!category) return categories.filter(name => name.toLowerCase().includes(search) && (name !== "Context" || sources.Context) && (name !== "Devices" || sources.Devices)).map(name => ({ category: name, label: name }));
  const used = new Set<string>();
  const options: ContextOption[] = [];
  for (const item of sources[category] ?? []) {
    if ("kind" in item && item.kind === "template") continue;
    if ("url" in item && !/^https?:\/\//i.test(item.url)) continue;
    const label = "title" in item ? item.title || item.url : item.name;
    const chat = category === "Context" ? item as ChatSource : undefined;
    const base = "@" + category + "/" + (chat?.token ?? slug(label));
    let token = base;
    for (let n = 2; used.has(token); n++) token = base + "_" + n;
    used.add(token);
    const url = "url" in item ? item.url : undefined;
    if ([label, token.slice(category.length + 2), url, chat?.fullName].some(value => value?.toLowerCase().includes(search))) {
      options.push({ category, label, token, detail: "detail" in item && typeof item.detail === "string" ? item.detail : undefined, reference: { category, id: item.id, url, title: category === "Devices" ? label : chat?.fullName } });
    }
  }
  return options;
}

const mentions = new RegExp(`(?:^|[\\s([{])(@(?:${categories.join("|")})\\/[\\p{L}\\p{M}\\p{N}_-]+)(?![\\p{L}\\p{M}\\p{N}_/-])`, "gu");
export function mentionRanges(text: string, tokens?: Set<string>) {
  const ranges: { start: number; end: number }[] = [];
  for (const match of text.matchAll(mentions)) {
    if (tokens && !tokens.has(match[1])) continue;
    const end = match.index! + match[0].length;
    ranges.push({ start: end - match[1].length, end });
  }
  return ranges;
}

export function hasMention(text: string, token: string) {
  return mentionRanges(text, new Set([token])).length > 0;
}

// Without anything that was picked, for example to check what the user asked for.
export const withoutMentions = (text: string) => text.replace(mentions, " ");

// What the user typed themselves. A chat called “Ask Opus to review it” must
// not count as a request for Opus.
export function withoutMentionNames(text: string, files: Attachment[]) {
  const tokens = new Set(files.filter(file => file.reference).map(file => file.name));
  if (!tokens.size) return text;
  let typed = "", cursor = 0;
  for (const { start, end } of mentionRanges(text, tokens)) {
    typed += text.slice(cursor, text.indexOf("/", start));
    cursor = end;
  }
  return typed + text.slice(cursor);
}

// Resolve only explicit picks, by identity. Never substitute another same-name document or a new page.
export function resolveContext(files: Attachment[], sources: ContextSources): Attachment[] {
  const count = files.filter(file => file.reference).length;
  if (!count) return files;
  const limit = Math.floor(96000 / count);
  return files.map(file => {
    const ref = file.reference;
    // Skills and earlier chats are read when the message is sent.
    if (!ref || ref.category === "Skills" || ref.category === "Context") return file;
    if (ref.category === "Devices") {
      return { ...file, context: JSON.stringify({ deviceId: ref.id, name: ref.title }) };
    }
    const item = sources[ref.category].find(value => value.id === ref.id);
    if (!item || ("url" in item && item.url !== ref.url)) {
      throw new Error(file.name + " is no longer available. Remove the mention or select it again.");
    }
    const data = "url" in item ? { title: item.title, url: item.url, type: "Page link" }
      : "viewport" in item ? { name: item.name, document: item.document, designPlan: item.designPlan,
        nodes: item.nodes, edges: item.edges, canvas: item.canvas?.elements.filter(element => !element.isDeleted) }
      : item;
    const json = JSON.stringify(data, (_, value) => typeof value === "string" && value.startsWith("data:") && value.includes(";base64,") ? "[embedded asset omitted]" : value);
    const context = json.length <= limit ? json : json.slice(0, limit) + "… [context truncated]";
    return { ...file, context };
  });
}
