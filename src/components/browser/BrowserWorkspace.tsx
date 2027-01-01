import { Hand } from "lucide-react";
import type { useBrowserPreview } from "../../hooks/useBrowserPreview";
import { useFileTabDrag } from "../../hooks/useFileTabDrag";
import { showDownload, type BrowserCitationRequest, type BrowserDownload, type BrowserTab } from "../../services/browser";
import { previewAgent } from "../../services/browserPreview";
import { useEffect, useRef, useState } from "react";
import { useBrowser } from "../../hooks/useBrowser";
import { useTabNavigation } from "../../hooks/useTabNavigation";
import { accentPresets, readableAccent } from "../../services/settings/accent";
import { shortcutValue } from "../../services/settings/shortcuts";
import BrowserHome from "./BrowserHome";
import BrowserIcon from "./BrowserIcon";
import BrowserSiteIcon from "./BrowserSiteIcon";
import "./BrowserWorkspace.css";

function Download({ file, onDismiss }: { file: BrowserDownload; onDismiss: () => void }) {
  const [error, setError] = useState("");
  const text = {
    started: `Downloading ${file.name}…`,
    saved: `${file.name} is in your Downloads folder.`,
    failed: `${file.name} could not be downloaded. Try again from the page.`,
  }[file.state];
  return (
    <div className="workspace-message browser-download" role="status">
      <span>{error || text}</span>
      {file.state === "saved" && !error && (
        <button onClick={() => void showDownload(file.key).catch(error => setError(String(error)))}>Show in folder</button>
      )}
      <button aria-label={`Dismiss ${file.name}`} onClick={onDismiss}>×</button>
    </div>
  );
}

export default function BrowserWorkspace({
  visible,
  light,
  citation,
  preview,
  onTabsChange,
  onCitationClosed,
}: {
  preview: ReturnType<typeof useBrowserPreview>;
  onTabsChange: (tabs: BrowserTab[]) => void;
  visible: boolean;
  light?: boolean;
  citation?: BrowserCitationRequest;
  onCitationClosed?: (requestId: string, returnToSource: boolean) => void;
}) {
  const browser = useBrowser(visible, citation, onCitationClosed, light, preview.controller);
  useEffect(() => { onTabsChange(browser.tabs); }, [browser.tabs, onTabsChange]);
  const drag = useFileTabDrag(undefined, !visible || browser.tabs.length < 2, browser.reorder);
  const selected = useTabNavigation(
    browser.tabs,
    browser.active,
    browser.select,
    visible && !drag.drag,
  );
  const [address, setAddress] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setAddress(browser.tab.url);
  }, [browser.tab.id, browser.tab.url]);
  useEffect(() => {
    if (!visible) return;
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    function focusAddress(event: KeyboardEvent) {
      if (event.defaultPrevented || shortcutValue(event, mac) !== "Mod+L") return;
      if (document.querySelector("dialog[open], [data-recording-shortcut]")) return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    }
    window.addEventListener("keydown", focusAddress);
    return () => window.removeEventListener("keydown", focusAddress);
  }, [visible]);
  return (
    <section
      className="browser-workspace"
      data-native-page={visible && browser.tab.url ? "" : undefined}
      style={{ display: visible ? undefined : "none" }}
      aria-label="Browser"
    >
      <div
        ref={drag.tabBar}
        className="editor-tabs browser-tabs"
        onPointerDown={drag.onPointerDown}
        onPointerMove={drag.onPointerMove}
        onPointerUp={drag.onPointerUp}
        onPointerCancel={drag.onPointerCancel}
        onLostPointerCapture={drag.onPointerCancel}
        onClickCapture={drag.onClickCapture}
        role="tablist"
        aria-label="Browser tabs"
      >
        {drag.drop?.x !== undefined && <span className="editor-tab-drop-indicator" style={{ left: drag.drop.x }} />}
        {browser.tabs.map((tab) => (
          <div
            ref={tab.id === browser.active ? selected : undefined}
            className={`editor-tab${tab.id === browser.active ? " active" : ""}`}
            key={tab.id}
            data-tab-path={tab.id}
            data-tab-kind="browser"
            data-dragging={drag.drag?.path === tab.id || undefined}
          >
            <button
              role="tab"
              aria-selected={tab.id === browser.active}
              title={tab.title}
              onClick={() => browser.select(tab.id)}
            >
              {tab.url ? <BrowserSiteIcon url={tab.url} /> : <BrowserIcon />}
              <span>{tab.preview ? previewAgent(tab.preview.owner) + " · " : ""}{tab.title}</span>
            </button>
            <button
              className="close-tab"
              aria-label={`Close ${tab.title}`}
              onClick={() => browser.close(tab.id)}
            >
              ×
            </button>
          </div>
        ))}
        <button
          className="browser-icon-button"
          aria-label="New browser tab"
          title="New tab"
          onClick={browser.add}
        >
          <BrowserIcon name="plus" />
        </button>
      </div>
      {browser.tab.url && (
        <div className="browser-toolbar">
          {(["back", "forward", "reload"] as const).map((action) => (
            <button
              key={action}
              className="browser-icon-button"
              aria-label={
                action === "back"
                  ? "Go back"
                  : action === "forward"
                    ? "Go forward"
                    : "Reload page"
              }
              title={action[0].toUpperCase() + action.slice(1)}
              onClick={() => void browser.action(action)}
            >
              <BrowserIcon name={action} />
            </button>
          ))}
          <form
            className="browser-address"
            onSubmit={(event) => {
              event.preventDefault();
              input.current?.blur();
              void browser.navigate(address);
            }}
          >
            <BrowserIcon name="search" />
            <input
              ref={input}
              aria-label="Search or enter a URL"
              placeholder="Search or enter a URL"
              value={address}
              onFocus={(event) => event.target.select()}
              onChange={(event) => setAddress(event.target.value)}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
            />
            {browser.shortcutNotice && (
              <span className="browser-shortcut-notice" role="status">{browser.shortcutNotice}</span>
            )}
            <span
              key={`${browser.tab.id}-${browser.tab.loadId}`}
              className="browser-loading"
              data-loading={browser.tab.loading}
              role="progressbar"
              aria-hidden={!browser.tab.loading}
              aria-label="Loading page"
            />
          </form>
          {browser.tab.preview && (
            <span className="browser-agent-status" role="status" style={{ color: readableAccent(accentPresets.Blue, !!light) }}>
              AI Agent is controlling this page
            </span>
          )}
        </div>
      )}
      {browser.tab.error && (
        <div className="workspace-message" role="alert">
          {browser.tab.error}
        </div>
      )}
      {browser.tab.notice && (
        <div className="workspace-message" role="status">
          {browser.tab.notice}
          <button
            aria-label="Dismiss browser notice"
            onClick={browser.dismissNotice}
          >
            ×
          </button>
        </div>
      )}
      {browser.downloads.map(file => (
        <Download key={file.key} file={file} onDismiss={() => browser.dismissDownload(file.key)} />
      ))}
      <div className="browser-content" ref={browser.surface}>
        {!browser.tab.url && browser.tab.forwardFromHome && (
          <button className="browser-icon-button browser-home-forward" aria-label="Go forward"
            title="Go forward" onClick={() => void browser.action("forward")}>
            <BrowserIcon name="forward" />
          </button>
        )}
        {!browser.tab.url && (
          <BrowserHome
            key={browser.tab.id}
            input={input}
            activities={browser.activities}
            onOpen={browser.navigate}
            onRemove={browser.removeActivity}
          />
        )}
      </div>
      {browser.tab.preview && (
        <div className="browser-agent-controls">
          <button type="button" onClick={() => preview.takeOver(browser.active)}
            title="End this agent’s browser access and keep the page open">
            <Hand size={15} aria-hidden="true" />
            Take over
          </button>
        </div>
      )}
    </section>
  );
}
