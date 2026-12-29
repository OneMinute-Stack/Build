import { useState } from "react";
import { durationsFor, type ApprovalAction, type Decide, type Duration } from "../../services/settings/approvals";
import { commandApproval, fullAccessApproval } from "../../services/settings/agent";
import type { NativeEvent } from "../../services/chat/native";
import { AgentMarkdown } from "./AgentMessages";

export default function AgentApproval({ request, onRespond, onAllowAll, onFullAccess, onOpenUrl, action, preferred, onDecide }: {
  request: NativeEvent;
  action?: ApprovalAction;
  preferred: Duration;
  onDecide: Decide;
  onOpenUrl: (url: string) => void;
  onAllowAll?: (request: NativeEvent) => Promise<void>;
  onFullAccess?: () => Promise<void>;
  onRespond: (id: string | number, result: unknown) => Promise<unknown>;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const p = request.params;
  const claude = request.method === "claude/permission";
  const questions = (claude ? p.input?.questions : p.questions) as { id?: string; question: string; header?: string; options?: { label: string; description?: string }[]; isSecret?: boolean; multiSelect?: boolean }[] | undefined;
  const inputRequest = !!questions?.length;
  const command = request.method === "item/commandExecution/requestApproval";
  const canAccept = !command || !!commandApproval(request);
  const file = request.method === "item/fileChange/requestApproval";
  const permissions = request.method === "item/permissions/requestApproval";
  // The project's own path would push the file name out of view.
  const path: string | undefined = p.input?.file_path ?? p.input?.notebook_path;
  const inProject = action && path?.startsWith(action.directory) ? /^[\\/](.+)/.exec(path.slice(action.directory.length))?.[1] : undefined;
  const shownPath = inProject ?? path;
  const elicitation = request.method === "mcpServer/elicitation/request" || request.method === "claude/elicitation";
  const supported = claude || inputRequest || command || file || permissions || elicitation;
  const schema = p.requestedSchema?.properties as Record<string, { type?: string; title?: string; description?: string; enum?: string[] }> | undefined;
  const supportedSchema = !schema || Object.values(schema).every(field => ["string", "number", "integer", "boolean"].includes(field.type ?? "string"));
  async function respond(allow: boolean, duration: Duration = "once") {
    setSending(true);
    try {
      if (action) return await onDecide(request, allow ? duration : "decline");
      let result: unknown;
      if (claude) result = allow ? { behavior: "allow", answers: Object.fromEntries((questions ?? []).map((q, i) => [q.question, answers[String(i)] ?? ""])) } : { behavior: "deny", message: "Declined by the user." };
      else if (inputRequest) result = { answers: Object.fromEntries((questions ?? []).map((q, i) => [q.id, { answers: allow ? [answers[String(i)] ?? ""] : [] }])) };
      else if (permissions) result = { permissions: allow ? p.permissions : {}, scope: "turn" };
      else if (elicitation) result = { action: allow ? "accept" : "decline", content: allow && schema ? Object.fromEntries(Object.entries(schema).map(([key, field]) => [key, field.type === "boolean" ? answers[key] === "true" : ["number", "integer"].includes(field.type ?? "") ? Number(answers[key]) : answers[key] ?? ""])) : null };
      else if (command || file) result = { decision: allow ? "accept" : "decline" };
      else result = { action: "cancel", success: false, contentItems: [{ type: "inputText", text: "This client does not support this request." }] };
      await onRespond(request.id!, result);
    } finally { setSending(false); }
  }
  const complete = !questions || questions.every((_, i) => !!answers[String(i)]?.trim());
  const formComplete = !schema || Object.entries(schema).every(([key, field]) => {
    const value = answers[key] ?? "";
    if (field.type === "boolean") return true;
    if (p.requestedSchema.required?.includes(key) && !value.trim()) return false;
    if (value && field.enum && !field.enum.includes(value)) return false;
    return !value || !["number", "integer"].includes(field.type ?? "") || (Number.isFinite(Number(value)) && (field.type !== "integer" || Number.isInteger(Number(value))));
  });
  return <section className="agent-approval" aria-label="Agent permission request">
    <strong>{inputRequest ? "Your input is needed" : p.toolName === "SandboxNetworkAccess" ? "Allow network access?" : claude ? `Allow ${p.toolName}?` : command ? "Allow command?" : file ? "Allow file changes?" : permissions ? "Allow requested access?" : elicitation ? "Input requested by a connected tool" : "Unsupported native request"}</strong>
    {(p.reason || p.message) && <p>{p.reason || p.message}</p>}
    {action ? <><pre>{p.command ?? p.input?.command ?? shownPath ?? action.label}</pre><p className="workspace-muted">{action.directory}</p>
      <p>A saved approval covers {action.covers}{!action.session && " Revoke in Settings → Permissions."}</p></>
      : <>{(p.command || p.input?.command) && <pre>{p.command || p.input.command}</pre>}{p.cwd && <p className="workspace-muted">{p.cwd}</p>}</>}
    {p.input?.plan && <AgentMarkdown text={p.input.plan} onOpenUrl={onOpenUrl} />}
    {questions?.map((question, i) => <fieldset key={question.id ?? i}><legend>{question.question}</legend>
      {question.options?.map(option => <label className="agent-question-option" key={option.label}><input type={question.multiSelect ? "checkbox" : "radio"} name={`${request.id}:${i}`} checked={question.multiSelect ? (answers[String(i)] ?? "").split(", ").includes(option.label) : answers[String(i)] === option.label} onChange={event => setAnswers(value => ({ ...value, [String(i)]: question.multiSelect ? (event.target.checked ? [...(value[String(i)] ? value[String(i)].split(", ") : []), option.label] : value[String(i)].split(", ").filter(label => label !== option.label)).join(", ") : option.label }))} /><span>{option.label}{option.description && <small>{option.description}</small>}</span></label>)}
      <input aria-label={question.question} type={question.isSecret ? "password" : "text"} placeholder="Your answer" value={answers[String(i)] ?? ""} onChange={event => setAnswers(value => ({ ...value, [String(i)]: event.target.value }))} />
    </fieldset>)}
    {elicitation && schema && Object.entries(schema).map(([key, field]) => <label key={key}>{field.title || key}{field.type === "boolean" ? <select value={answers[key] ?? "false"} onChange={event => setAnswers(value => ({ ...value, [key]: event.target.value }))}><option value="false">No</option><option value="true">Yes</option></select> : field.enum ? <select value={answers[key] ?? ""} onChange={event => setAnswers(value => ({ ...value, [key]: event.target.value }))}><option value="">Select…</option>{field.enum.map(value => <option key={value}>{value}</option>)}</select> : <input required={p.requestedSchema.required?.includes(key)} type={["number", "integer"].includes(field.type ?? "") ? "number" : "text"} value={answers[key] ?? ""} onChange={event => setAnswers(value => ({ ...value, [key]: event.target.value }))} />}</label>)}
    <details><summary>Request details</summary><pre>{JSON.stringify(p, null, 2)}</pre></details>
    {!supported && <p>This native request is not supported by Build yet. Cancel it to continue.</p>}
    {elicitation && p.url && <p>Complete this request at the URL shown in the details before accepting.</p>}
    <div className="agent-approval-actions">
      <button type="button" disabled={sending} onClick={() => void respond(false)}>{supported ? "Decline" : "Cancel request"}</button>
      {action ? durationsFor(action).map(option => <button key={option.value} type="button" disabled={sending}
        className={option.value === preferred ? "is-preferred" : undefined} title={option.description}
        onClick={() => void respond(true, option.value)}>{option.label}</button>) : supported && canAccept && <button type="button" disabled={sending || !complete || !supportedSchema || !formComplete} onClick={() => void respond(true)}>{inputRequest ? "Send answer" : "Allow once"}</button>}
      {onFullAccess && fullAccessApproval(request) && <button type="button" disabled={sending}
        title="Approve pending and future access requests for this provider in this project" onClick={() => void onFullAccess()}>Full access…</button>}
      {onAllowAll && commandApproval(request) && <button type="button" disabled={sending} title="Allow all pending and future commands until this turn ends" onClick={() => void onAllowAll(request)}>Allow all commands this turn</button>}
    </div>
  </section>;
}
