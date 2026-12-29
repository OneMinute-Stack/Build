import { useEffect, useState } from "react";
import { Bot, CodeXml, Cpu, Database, Info, Keyboard, LockKeyhole, Palette, Search, Settings2, ShieldCheck, SlidersHorizontal, X } from "lucide-react";
import { updatePreferences, usePreferences } from "../hooks/usePreferences";
import { SettingsContext } from "../components/settings/Controls";
import ShortcutSettings from "../components/settings/ShortcutSettings";
import ProviderSettings from "../components/settings/ProviderSettings";
import { AboutSettings, AdvancedSettings, AgentSettings, AppearanceSettings, EditorSettings, GeneralSettings, IntelligenceSettings, PermissionSettings, PrivacySettings, type Updates } from "../components/settings/BuildSettings";
import "./SettingsPage.css";

const categories = [
  ["General", Settings2, "startup home last project updates language releases"],
  ["Appearance", Palette, "theme light dark system accent color colour custom code font size weight bold regular editor syntax highlighting palette keywords strings comments brackets UI scaling zoom interface density compact"],
  ["Editor", CodeXml, "font typography tab size indentation formatting word wrap auto-save autosave"],
  ["Keyboard Shortcuts", Keyboard, "keybindings hotkeys customize search commands"],
  ["AI Providers", Cpu, "Codex Claude Code default models ChatGPT account"],
  ["Agent Behavior", Bot, "planning plan workflow custom instructions reasoning preferences"],
  ["Permissions", ShieldCheck, "file access sandbox dependency installation network requests approvals"],
  ["Project Intelligence", Database, "analyzer indexing exclusions storage management cache imports folders"],
  ["Privacy & Data", LockKeyhole, "storage database backups local data conversation history chat telemetry analytics crash error reports recent projects browser"],
  ["Advanced", SlidersHorizontal, "diagnostics system information debugging cache management"],
  ["About Build", Info, "version release notes updates"],
] as const;
type Category = typeof categories[number][0];
export default function SettingsPage({ onClose, onHistory, connected, updates, showCategories }: { showCategories: boolean; onClose: () => void; onHistory: () => void; connected: boolean; updates: Updates }) {
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]")) return;
      const target = event.target;
      if (target === document.body || (target instanceof Element && target.closest(".build-settings, [data-activity-id=settings]"))) onClose();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onClose]);
  const values = usePreferences();
  const [selection, select] = useState<Category>("General");
  const [query, setQuery] = useState("");
  const [failed, setFailed] = useState(false);
  const visible = categories.filter(([name,, keywords]) => query.trim().toLowerCase().split(/\s+/).every(term => (name + " " + keywords).toLowerCase().includes(term)));
  const active = visible.find(([name]) => name === selection)?.[0] ?? visible[0]?.[0];
  function content() {
    switch (active) {
      case "General": return <GeneralSettings updates={updates} />;
      case "Appearance": return <AppearanceSettings />;
      case "Editor": return <EditorSettings />;
      case "Keyboard Shortcuts": return <ShortcutSettings />;
      case "AI Providers": return <ProviderSettings connected={connected} />;
      case "Agent Behavior": return <AgentSettings />;
      case "Permissions": return <PermissionSettings />;
      case "Project Intelligence": return <IntelligenceSettings />;
      case "Privacy & Data": return <PrivacySettings onHistory={onHistory} />;
      case "Advanced": return <AdvancedSettings />;
      case "About Build": return <AboutSettings updates={updates} />;
    }
  }
  function choose(category: Category) { select(category); setQuery(""); }
  return <section className="build-settings" aria-label="Settings">
    <div className="pref-bar">
      <span>Settings</span>
      <button className="pref-icon" aria-label="Close settings" title="Close settings (Esc)" onClick={onClose}><X /></button>
    </div>
    <div className="pref-body">
      <nav id="settings-categories" aria-label="Settings categories" hidden={!showCategories}>
        <label className="pref-search"><Search /><input type="search" placeholder="Search settings" aria-label="Search settings" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => {
          if (e.key === "Enter" && active) choose(active);
          if (e.key === "Escape" && query) { e.preventDefault(); setQuery(""); }
        }} /></label>
        <div className="pref-links">{visible.map(([name, Icon]) =>
          <button type="button" key={name} aria-current={active === name ? "page" : undefined} className={!query && ["AI Providers","Project Intelligence","About Build"].includes(name) ? "pref-separate" : undefined} onClick={() => choose(name)}>
            <Icon />{name}{name === "About Build" && updates.label && <span aria-label="Update available" className="pref-dot" />}
          </button>
        )}</div>
      </nav>
      <SettingsContext.Provider value={{ values, change: patch => setFailed(!updatePreferences(patch)) }}>
        <div className="pref-scroll" key={active}>
          <div className="pref-content">
            <h1>{active || "No matching settings"}</h1>
            {failed && <p role="alert">Couldn’t save this change. Check local storage and try again.</p>}
            {active ? content() : <button className="pref-action" onClick={() => setQuery("")}>Clear search</button>}
          </div>
        </div>
      </SettingsContext.Provider>
    </div>
  </section>;
}
