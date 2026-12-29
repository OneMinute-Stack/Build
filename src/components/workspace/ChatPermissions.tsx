import { Ban, Check, FolderCheck, LockKeyhole, MessageSquare, Shield, ShieldAlert, ShieldCheck } from "lucide-react";
import { durations, durationsFor, type ApprovalAction, type Decide, type Duration } from "../../services/settings/approvals";
import type { NativeEvent, Provider } from "../../services/chat/native";
import type { CodingPermission } from "../../services/settings/agent";
import WorkspaceSelect, { type WorkspaceOption } from "./WorkspaceSelect";

export default function ChatPermissions({ provider, permission, locked, full, blocked, planning, testing, disabled, liveAccess, onChange, preferred, onPrefer, pending, onDecide }: {
  preferred: Duration;
  onPrefer: (duration: Duration) => void;
  pending?: ApprovalAction & { request: NativeEvent };
  onDecide: Decide;
  provider: Provider;
  permission: CodingPermission;
  locked: boolean;
  full: boolean;
  blocked: boolean;
  planning: boolean;
  testing: boolean;
  disabled: boolean;
  liveAccess: boolean;
  onChange: (permission: CodingPermission | "full") => void;
}) {
  if (testing) return <WorkspaceSelect label="Permissions" iconOnly disabled value="verify"
    options={[{ value: "verify", label: "Read-only testing", icon: LockKeyhole }]} onChange={() => {}} />;
  const codex = provider === "codex";
  const active = full && !blocked && (!planning || liveAccess) && permission !== "read-only";
  const icons = { once: Check, conversation: MessageSquare, project: FolderCheck };
  const options: WorkspaceOption[] = [
    {
      value: "ask", label: "Ask for approval", icon: Shield, disabled: locked || (disabled && !(liveAccess && active && permission === "ask")),
      description: locked ? "Read only is enforced in Settings → Permissions."
        : codex ? "Edit project files. Ask for extra access."
        : "Ask before editing files or using extra access.",
    },
    codex
      ? { value: "read-only", label: "Read only", icon: LockKeyhole, disabled, description: "Inspect files without editing them." }
      : { value: "acceptEdits", label: "Accept edits", icon: ShieldCheck, disabled: disabled && !(liveAccess && active && permission === "acceptEdits"), description: "Allow file edits automatically in Agent mode." },
    {
      value: "full", label: "Full access", icon: ShieldAlert, disabled: (disabled && !liveAccess) || blocked,
      description: blocked ? "Restricted by Settings → Permissions."
        : liveAccess ? "Approve pending and future access requests now. Start the next turn with full access."
        : "Run commands, use the network and edit files anywhere without asking.",
    },
    ...(full && !active ? [{ value: "revoke", label: "Revoke saved full access", icon: Ban, disabled,
      description: "Full access is paused for this chat.", action: () => onChange("ask") }] : []),
    ...(pending ? [{ value: "request", label: pending.label, description: "A saved approval covers " + pending.covers, disabled: true, group: "duration", icon: Shield }] : []),
    ...(pending ? durationsFor(pending) : active ? [] : durations).map(option => ({
      ...option, icon: icons[option.value], group: "duration", disabled: locked || permission === "read-only",
      checked: pending ? undefined : preferred === option.value,
      // Without a request, this only chooses the highlighted button.
      description: pending ? option.description : option.value === preferred ? "Highlighted on new requests." : "Highlight this answer on new requests.",
      action: () => pending ? void onDecide(pending.request, option.value) : onPrefer(option.value),
    })),
    ...(pending ? [{ value: "decline", label: "Decline", group: "duration", icon: Ban,
      action: () => void onDecide(pending.request, "decline") }] : []),
  ];
  return <WorkspaceSelect key={pending ? String(pending.request.id) : "defaults"} label="Permissions" iconOnly menuClassName="chat-permissions-menu"
    value={active ? "full" : locked ? "read-only" : permission} options={options}
    onChange={value => {
      if (value === "full" || value === "ask" || value === "read-only" || value === "acceptEdits") onChange(value);
    }} />;
}
