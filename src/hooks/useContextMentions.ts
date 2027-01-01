import { deviceTargets } from "../services/deviceTargets";
import { listSkills } from "../services/chat/projectSkills";
import { useEffect, useId, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type RefObject } from "react";
import { chatSources, contextOptions, mentionAt, type ContextOption, type ContextSources } from "../services/chat/workspaceContext";
import { pastedChat } from "../services/chat/copiedChats";
import type { ChatList } from "../services/chat/codingChats";
import type { Attachment } from "../services/chat/native";

type MentionRange = NonNullable<ReturnType<typeof mentionAt>> & { fromButton?: boolean };

export function useContextMentions(workspace: string, input: RefObject<HTMLTextAreaElement | null>, draft: string,
  sources: ContextSources, update: (text: string, picked?: Attachment) => void, { earlier, testing }: { earlier?: ChatList; testing: boolean }) {
  const listId = useId();
  const [range, setRange] = useState<MentionRange>();
  const [index, setIndex] = useState(0);
  const loadDesigns = range?.category === "Designs" ? sources.loadDesigns : undefined;
  useEffect(() => { loadDesigns?.(); }, [loadDesigns]);
  const showDevices = testing && range?.category === "Devices";
  const [devices, setDevices] = useState<ContextSources["Devices"]>();
  const [deviceError, setDeviceError] = useState("");
  useEffect(() => {
    if (!showDevices) return;
    let live = true;
    deviceTargets().then(items => { if (live) setDevices(items); }, () => {
      if (live) setDeviceError("Could not list devices.");
    });
    return () => { live = false; setDevices(undefined); setDeviceError(""); };
  }, [showDevices]);
  const deviceStatus = deviceError || (!devices ? "Loading devices…" : !devices.length ? "Create a virtual device or connect a phone in Devices" : "");
  const showSkills = range?.category === "Skills";
  const [skills, setSkills] = useState<ContextSources["Skills"]>();
  const [skillsError, setSkillsError] = useState("");
  const [skillsRevision, refreshSkills] = useState(0);
  useEffect(() => {
    if (!showSkills) return;
    const synced = (event: Event) => {
      if ((event as CustomEvent<{ workspace: string }>).detail.workspace === workspace) refreshSkills(value => value + 1);
    };
    window.addEventListener("project-skills-synced", synced);
    return () => window.removeEventListener("project-skills-synced", synced);
  }, [showSkills, workspace]);
  useEffect(() => {
    if (!showSkills) return;
    let live = true;
    listSkills(workspace).then(items => { if (live) setSkills(items); })
      .catch(() => { if (live) setSkillsError("Could not read .oneminute/skills/"); });
    return () => { live = false; setSkills(undefined); setSkillsError(""); };
  }, [showSkills, workspace, skillsRevision]);
  const skillsStatus = skillsError || (!skills ? "Loading skills…" : !skills.length ? "Add .md files to .oneminute/skills/" : "");
  const showChats = range?.category === "Context";
  const { chats, cursor, loading, more, open: refresh } = earlier ?? {};
  const listed = useMemo(() => chats && chatSources(chats), [chats]);
  const requested = useRef<string | null>(undefined);
  useEffect(() => {
    // Search covers every chat, so list the remaining pages while this is open.
    // A page that fails is not requested again until the list is reopened.
    if (!showChats) requested.current = undefined;
    else if (requested.current === undefined && refresh) { requested.current = null; refresh(); }
    else if (cursor && !loading && cursor !== requested.current) { requested.current = cursor; more!(); }
  }, [showChats, cursor, loading]);
  const chatsStatus = loading ? "Loading chats…" : !chats?.length ? "No earlier coding chats yet" : "";
  const options = range ? contextOptions({ ...sources, Devices: testing ? devices ?? [] : undefined, Skills: skills, Context: listed }, range.category, range.query) : [];
  const active = Math.min(index, Math.max(0, options.length - 1));
  const close = () => setRange(undefined);
  useEffect(() => { if (!draft) close(); }, [draft]);

  function change(text: string, caret: number) {
    // A space can complete an exact typed name. Pasting arbitrary text never selects private data.
    const completed = range?.category && caret === range.end + 1 && text[caret - 1] === " "
      ? options.find(option => option.token === text.slice(range.start, caret - 1)) : undefined;
    update(text, completed?.token && completed.reference
      ? { id: crypto.randomUUID(), name: completed.token, reference: completed.reference } : undefined);
    const next = mentionAt(text, caret);
    const offered = next?.category === "Context" ? earlier : next?.category !== "Devices" || testing;
    setRange(offered ? next : undefined);
    setIndex(0);
  }
  function replace(start: number, end: number, value: string, picked?: Attachment) {
    const next = draft.slice(0, start) + value + draft.slice(end);
    const caret = start + value.length;
    if (picked) { update(next, picked); close(); }
    else change(next, caret);
    input.current?.focus();
    requestAnimationFrame(() => {
      if (input.current?.value === next) input.current.setSelectionRange(caret, caret);
    });
  }
  // Copying a chat from the session list and pasting its name is a pick too.
  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const chat = earlier && pastedChat(workspace, event.clipboardData.getData("text/plain"), earlier.chats);
    if (!chat) return false;
    event.preventDefault();
    const { selectionStart: start, selectionEnd: end } = event.currentTarget;
    const space = start && !/\s/.test(draft[start - 1]) ? " " : "";
    replace(start, end, space + chat.token + " ", { id: crypto.randomUUID(), name: chat.token, reference: chat.reference });
    return true;
  }
  function open() {
    const field = input.current;
    if (!field) return;
    if (range) return close();
    const { selectionStart: start, selectionEnd: end } = field;
    const existing = start === end ? mentionAt(draft, start) : undefined;
    field.focus();
    setRange({ ...(existing ?? { start, end, category: undefined, query: "" }), fromButton: true });
    setIndex(0);
  }
  function navigate(category?: ContextOption["category"]) {
    if (!range) return;
    if (range.fromButton) {
      setRange({ ...range, category, query: "" });
      setIndex(0);
    } else replace(range.start, range.end, category ? "@" + category + "/" : "@");
  }
  function pick(option: ContextOption) {
    if (!range) return;
    if (!option.reference || !option.token) return navigate(option.category);
    const space = range.fromButton && range.start && !/\s/.test(draft[range.start - 1]) ? " " : "";
    replace(range.start, range.end, space + option.token + " ", {
      id: crypto.randomUUID(), name: option.token, reference: option.reference,
    });
  }
  function back() { navigate(); }
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!range || event.nativeEvent.isComposing) return false;
    const key = event.key;
    if (key === "Escape") {
      if (!range.fromButton && !range.query) replace(range.start, range.end, "");
      close();
    }
    else if (range.fromButton && key === "Backspace") {
      if (range.query) { setRange({ ...range, query: range.query.slice(0, -1) }); setIndex(0); }
      else if (range.category) back();
      else close();
    } else if (range.fromButton && key.length === 1 && key !== "@" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      if (key === "/" && !range.category && options[active]) pick(options[active]);
      else { setRange({ ...range, query: range.query + key }); setIndex(0); }
    } else if (key === "Enter" && !event.shiftKey && !options.length) close();
    else if (key === "ArrowUp" || key === "ArrowDown") {
      if (options.length) setIndex((active + (key === "ArrowUp" ? -1 : 1) + options.length) % options.length);
    } else if (key === "ArrowLeft" && range.category && !range.query) back();
    else if ((key === "Enter" || key === "Tab") && !event.shiftKey && options[active]) pick(options[active]);
    else {
      if (["ArrowLeft", "ArrowRight", "Home", "End", "Enter", "Tab"].includes(key)) close();
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  const status = showDevices ? deviceStatus : showSkills ? skillsStatus : showChats ? chatsStatus : loadDesigns ? "Loading designs…" : "";
  return { listId, range, status, options, active, setIndex, pick, back, open, close, change, paste, keyDown };
}
