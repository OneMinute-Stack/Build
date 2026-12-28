import type { RefObject } from "react";
import type { BrowserActivity } from "../../services/browserHistory";
import { displayKeys } from "../../services/settings/shortcuts";
import BrowserIcon from "./BrowserIcon";
import BrowserShortcuts from "./BrowserShortcuts";
import RecentActivities from "./RecentActivities";
import "./BrowserHome.css";

type Props = {
  input: RefObject<HTMLInputElement | null>;
  activities: BrowserActivity[];
  onOpen: (url: string) => void;
  onRemove: (url: string) => void;
};

const mac = /Mac|iPhone|iPad/.test(navigator.platform);

export default function BrowserHome({ input, activities, onOpen, onRemove }: Props) {
  return (
    <div className="browser-new-tab">
      <div className="browser-home" onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
        if (!["ArrowUp", "ArrowDown", "Escape"].includes(event.key)) return;
        const entries = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".browser-recent-open"));
        const index = entries.indexOf(event.target as HTMLButtonElement);
        if (index < 0 && event.target !== input.current) return;
        if (index < 0 && (event.key !== "ArrowDown" || !entries.length)) return;
        event.preventDefault();
        if (event.key === "Escape" || (index === 0 && event.key === "ArrowUp")) input.current?.focus();
        else entries[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
      }}>
        <form className="browser-address" role="search" onSubmit={event => {
          event.preventDefault();
          const query = String(new FormData(event.currentTarget).get("query")).trim();
          if (query) onOpen(query);
        }}>
          <label>
            <BrowserIcon name="search" />
            <input ref={input} name="query" aria-label="Search the web or enter a URL" placeholder="Search the web or enter a URL"
              aria-keyshortcuts={mac ? "Meta+L" : "Control+L"} autoCapitalize="off" autoComplete="off" spellCheck={false} />
            <kbd aria-hidden="true">{displayKeys("Mod+L", mac).join(" ")}</kbd>
          </label>
        </form>
        <RecentActivities activities={activities} onOpen={onOpen} onRemove={onRemove} />
        <BrowserShortcuts onOpen={onOpen} />
      </div>
    </div>
  );
}
