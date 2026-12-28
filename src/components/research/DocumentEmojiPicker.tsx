import { useEffect, useId, useMemo, useRef, useState } from "react";

import { Smile } from "lucide-react";

export default function DocumentEmojiPicker({ onSelect }: { onSelect: (emoji: string) => void }) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState("");
  const [emoji, setEmoji] = useState<string[][]>([]);
  const [error, setError] = useState(false);
  const [category, setCategory] = useState("");
  const [limit, setLimit] = useState(120);
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && !emoji.length) {
      setError(false);
      import("../../data/emoji.json").then(data => setEmoji(data.default)).catch(() => setError(true));
    }
  }, [open, emoji.length]);
  useEffect(() => { setLimit(120); grid.current?.scrollTo(0, 0); }, [query, category, open]);
  const categories = useMemo(() => [...new Set(emoji.map(entry => entry[2]))], [emoji]);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const matches = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return emoji.filter(([symbol, name, group]) => (!category || group === category) &&
      terms.every(term => `${symbol} ${name} ${group}`.toLowerCase().includes(term)));
  }, [emoji, query, category]);
  return <div className="document-emoji-picker" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }} onKeyDown={event => { if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}>
    <button ref={trigger} className="document-toolbar-icon" type="button" title="Insert emoji" aria-label="Insert emoji" aria-expanded={open} aria-controls={id} onClick={() => { setQuery(""); setCategory(""); setOpen(value => !value); }}><Smile size={16} strokeWidth={1.5} aria-hidden="true" /></button>
    {open && <div id={id} className="document-emoji-popover" role="dialog" aria-label="Choose an emoji">
      <input aria-label="Search emoji" placeholder="Search emoji…" value={query} onChange={event => setQuery(event.target.value)} />
      <select className="document-emoji-category" aria-label="Emoji category" value={category} onChange={event => setCategory(event.target.value)}>
        <option value="">All emojis</option>{categories.map(name => <option key={name}>{name}</option>)}
      </select>
      <div ref={grid} className="document-emoji-grid" onScroll={event => {
        const element = event.currentTarget;
        if (element.scrollTop + element.clientHeight >= element.scrollHeight - 80) setLimit(value => Math.min(value + 120, matches.length));
      }}>{matches.slice(0, limit).map(([symbol, name]) => <button type="button" key={symbol} aria-label={name} title={name}
        // WKWebView can blur the search input without focusing the clicked button.
        // Keep focus until click inserts the emoji, otherwise onBlur removes it first.
        onMouseDown={event => event.preventDefault()}
        onClick={() => { onSelect(symbol); setOpen(false); }}>{symbol}</button>)}</div>
      {limit < matches.length && <button type="button" className="document-emoji-more" onMouseDown={event => event.preventDefault()} onClick={() => setLimit(value => value + 120)}>Show more emojis</button>}
      {!emoji.length && <p role="status">{error ? "Could not load emojis. Close and reopen to retry." : "Loading emojis…"}</p>}
      {emoji.length > 0 && !matches.length && <p>No matching emoji</p>}
    </div>}
  </div>;
}
