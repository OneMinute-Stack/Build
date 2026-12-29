import DevicesIcon from "../devices/DevicesIcon";
import { mentionRanges, type Category } from "../../services/chat/workspaceContext";
import type { Attachment } from "../../services/chat/native";
import { useLayoutEffect, useRef, type RefObject, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, BookOpen, Globe, LayoutDashboard, MessagesSquare, Palette } from "lucide-react";
import type { useContextMentions } from "../../hooks/useContextMentions";

const icons = { Research: LayoutDashboard, Designs: Palette, Browser: Globe, Devices: DevicesIcon, Skills: BookOpen, Context: MessagesSquare };
const hints: Partial<Record<Category, string>> = { Browser: "Title and URL", Context: "Summary of an earlier chat" };

export default function ContextMentions({ menu }: { menu: ReturnType<typeof useContextMentions> }) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const popup = list.current?.parentElement;
    const field = popup?.parentElement?.querySelector("textarea");
    const area = popup?.closest(".workspace-chat-content");
    if (!popup || !field || !area) return;
    const position = () => {
      const bounds = area.getBoundingClientRect();
      const input = field.getBoundingClientRect();
      const above = input.top - bounds.top, below = bounds.bottom - input.bottom;
      const down = above < popup.scrollHeight + 8 && below > above;
      popup.style.maxHeight = Math.max(0, (down ? below : above) - 8) + "px";
      popup.style.top = (down ? field.offsetTop + field.offsetHeight + 4 : field.offsetTop - popup.offsetHeight - 4) + "px";
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(area);
    observer.observe(field);
    area.addEventListener("scroll", position);
    return () => { observer.disconnect(); area.removeEventListener("scroll", position); };
  }, [menu.range, menu.options.length]);
  useLayoutEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [menu.active, menu.range]);
  const category = menu.range?.category;
  return <div className="design-context-menu chat-context-menu" onMouseDown={event => event.preventDefault()}>
    {category && <button type="button" tabIndex={-1} onClick={menu.back} aria-label="Back to context sources">
      <ChevronLeft />{category}{hints[category] && <small>{hints[category]}</small>}
    </button>}
    {menu.range?.fromButton && menu.range.query && <div className="chat-context-filter">{menu.range.query}</div>}
    <div ref={list} role="listbox" aria-label="Context sources" id={menu.listId}>
      {menu.options.map((option, index) => {
        const Icon = icons[option.category];
        return <button type="button" role="option" tabIndex={-1} id={menu.listId + "-" + index}
          key={option.reference?.id ?? option.category} aria-selected={index === menu.active}
          aria-label={option.label} title={option.reference?.url || option.reference?.title || option.token || option.label}
          onMouseMove={() => menu.setIndex(index)} onClick={() => menu.pick(option)}>
          <Icon /><span>{option.label}</span>
          {!option.reference && <ChevronRight />}
          {option.reference?.url && <small>{new URL(option.reference.url).hostname}</small>}
          {option.detail && <small>{option.detail}</small>}
        </button>;
      })}
      {!menu.options.length && <div role="status">{menu.status ? menu.status : menu.range?.query ? "No matches" : category === "Browser" ? "No open websites" : "Nothing saved yet"}</div>}
    </div>
  </div>;
}

// Paint the styled draft underneath the native textarea, which handles input, selection and the caret.
export function MentionHighlights({ input, draft, attachments }: {
  input: RefObject<HTMLTextAreaElement | null>; draft: string; attachments: Attachment[];
}) {
  const layer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const field = input.current, mirror = layer.current;
    if (!field || !mirror) return;
    const sync = () => {
      mirror.style.width = field.clientWidth + "px";
      mirror.scrollTop = field.scrollTop;
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(field);
    field.addEventListener("scroll", sync);
    return () => { observer.disconnect(); field.removeEventListener("scroll", sync); };
  }, [input]);
  const tokens = new Set(attachments.filter(file => file.reference).map(file => file.name));
  return <div ref={layer} className="chat-mention-highlights" aria-hidden="true"><MentionText text={draft} tokens={tokens} />{"\u200b"}</div>;
}

export function MentionText({ text, tokens }: { text: string; tokens?: Set<string> }) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const { start, end } of mentionRanges(text, tokens)) {
    parts.push(text.slice(cursor, start), <mark className="chat-context-mention" key={start}>{text.slice(start, end)}</mark>);
    cursor = end;
  }
  return <>{parts}{text.slice(cursor)}</>;
}
