import { useContext } from "react";
import { useHarnessModels } from "../../hooks/useHarnessModels";
import { Group, Row, Select, SettingsContext } from "./Controls";

export default function ProviderSettings({ connected }: { connected: boolean }) {
  const catalog = useHarnessModels(true);
  const { values } = useContext(SettingsContext);
  return <>
    <Group title="Coding Agents"><Select field="provider" title="Default provider" description="Used when opening a new coding chat if available." /></Group>
    {(["codex", "claude"] as const).map(provider => {
      const models = catalog.models.filter(model => model.provider === provider);
      const field = provider === "codex" ? "codexModel" : "claudeModel";
      const name = provider === "codex" ? "Codex" : "Claude Code";
      const selected = values[field];
      const unavailable = selected && !models.some(m => m.id === selected);
      return <Group title={name} key={provider}>
        <Row title={provider === "codex" ? "ChatGPT account" : "Claude CLI"} description={provider === "codex" ? "Uses your existing Build sign-in." : "Uses Claude Code’s native sign-in and account limits on this device."}>
          <span>{provider === "codex" ? connected ? "Connected" : "Disconnected" : models.length ? "Available" : catalog.loading ? "Checking…" : "Unavailable"}</span>
        </Row>
        <Select field={field} title={`${name} model`} options={[{ value: "", label: "Provider default" }, ...(unavailable ? [{ value: selected, label: selected + " (unavailable)" }] : []), ...models.map(m => ({ value: m.id, label: m.name }))]} />
      </Group>;
    })}
    {catalog.errors.map(error => <p key={error} role="status">{error}</p>)}
  </>;
}
