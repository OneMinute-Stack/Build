import { MentionText } from "./ContextMentions";
import { remarkContextMentions } from "../../services/chat/mentionMarkdown";
import { useAgentProgress } from "../../hooks/useAgentProgress";
import type { AgentProgress } from "../../services/chat/progress";
import { directionBoardUrl, remarkDirectionLink } from "../../services/designAI/links";
import { designResponseGroups } from "../../services/designAI/transcript";
import type { LoadResearchTokenUsage } from "../../services/researchAI/tokenUsage";
import ResearchEvidenceFooter from "../research/ResearchEvidenceFooter";
import { researchCitation, researchFooters, type EvidenceFooter } from "../../services/researchAI/evidence";
import { Fragment, memo, useEffect, useMemo, useState, type ReactNode } from "react";
import AgentMessageActions from "./AgentMessageActions";
import AgentMessageImages, { AgentMarkdownImage } from "./AgentMessageImages";
import AgentToolImage from "./AgentToolImage";
import { ChevronRight, CirclePause, CircleStop, FileText, ImageIcon, Globe, LoaderCircle, Pencil, Search, SquareTerminal, Wrench, Brain, Box, BookOpen } from "lucide-react";
import Markdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { AgentItem, LoadImageView, ResearchSource } from "../../services/chat/native";
import { activitySummary, activityRowTitle, completedTasks, diffCounts, fileName, groupActivities, isActivityFailed, isActivityRunning, isThinkingPlaceholder } from "../../services/chat/activity";

type DirectionBoardLink = { id: string; linkMentions: boolean; open: () => void };
export const AgentMarkdown = memo(function AgentMarkdown({ text, directionBoard, onOpenFile, onOpenUrl }: { text: string; directionBoard?: DirectionBoardLink; onOpenFile?: (path: string) => void; onOpenUrl: (url: string) => void }) {
  return <Markdown urlTransform={url => /^(?:file:\/\/|[a-z]:[\\/])/i.test(url) ? url : defaultUrlTransform(url)} remarkPlugins={[remarkGfm, remarkContextMentions, [remarkDirectionLink, { url: directionBoard?.linkMentions ? directionBoardUrl(directionBoard.id) : undefined }]]} components={{
    a: ({ href, children }) => <a href={href} className={directionBoard && href === directionBoardUrl(directionBoard.id) ? "design-direction-research-link" : undefined} onClick={event => { event.preventDefault(); if (directionBoard && href === directionBoardUrl(directionBoard.id)) { directionBoard.open(); return; } if (href && /^https?:\/\//i.test(href)) { onOpenUrl(href); } else if (href) onOpenFile?.(href); }}>{children}</a>,
    img: AgentMarkdownImage,
  }}>{text}</Markdown>;
});
const activityIcons = { image: ImageIcon, command: SquareTerminal, read: FileText, search: Search, edit: Pencil, skill: BookOpen, tool: Wrench, thinking: Brain, compaction: Brain, model: Box };
function FileChanges({ item, onOpenFile }: { item: AgentItem; onOpenFile: (path: string) => void }) {
  return <>{item.changes?.map((change, index) => {
    const counts = diffCounts(change.diff);
    return <div className="agent-file-change" key={`${change.path}:${index}`}>
      <button type="button" title={change.path} aria-label={`Open ${change.path}`} onClick={() => onOpenFile(change.path)}><FileText aria-hidden="true" /><span>{fileName(change.path)}</span>
        {isActivityRunning(item) && <small>Pending</small>}
        {(counts.added > 0 || counts.removed > 0) && <span className="agent-diff-counts">{counts.added > 0 && <span className="agent-lines-added">+{counts.added}</span>}{counts.removed > 0 && <span className="agent-lines-removed">−{counts.removed}</span>}</span>}
        <ChevronRight className="agent-disclosure" aria-hidden="true" />
      </button>
    </div>;
  })}</>;
}
function AgentResponseFooter({ onReviewChanges, children }: { onReviewChanges?: () => void; children?: ReactNode }) {
  return <footer className="agent-response-footer">{onReviewChanges && <button className="agent-review-changes" type="button" onClick={onReviewChanges}>Review changes</button>}{children}</footer>;
}
const ActivityDetails = memo(function ActivityDetails({ item, index, onOpenFile, loadImageView }: { item: AgentItem; index?: number; loadImageView?: LoadImageView; onOpenFile: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  const failed = isActivityFailed(item);
  const status = failed ? "Failed" : isActivityRunning(item) ? "Running" : item.status === "interrupted" ? "Stopped" : "Completed";
  const content = (index === undefined || open) && <>
    {item.activity === "image" && <AgentToolImage item={item} loadImageView={loadImageView} />}
    {item.detail && <pre aria-label="Input">{item.detail}</pre>}
    {item.text && <pre aria-label="Output">{item.text}</pre>}
    {item.changes?.map((change, i) => change.diff && <pre key={i} aria-label={change.path}>{change.diff}</pre>)}
    {index !== undefined && <FileChanges item={item} onOpenFile={onOpenFile} />}
    {item.activity !== "image" && !item.detail && !item.text && !item.changes?.length && <p>{status}</p>}
  </>;
  if (index === undefined) return <div className="agent-activity-call">{content}</div>;
  const title = activityRowTitle(item);
  const Icon = item.webSearch ? Globe : activityIcons[item.activity ?? "tool"];
  return <details className="agent-activity-row agent-activity-call" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      <Icon aria-hidden="true" />
      <span className="agent-activity-title" title={title}>{index + 1}. {title}</span>
      <span className={failed ? "agent-activity-failed" : undefined}>{status}</span>
      <ChevronRight className="agent-disclosure" aria-hidden="true" />
    </summary>
    {content}
  </details>;
});

function AgentActivity({ items, taskSummary, onReviewChanges, onOpenFile, onOpenSource, loadImageView }: { loadImageView?: LoadImageView; onOpenSource: (source: ResearchSource) => void; items: AgentItem[]; taskSummary?: string; onReviewChanges?: () => void; onOpenFile: (path: string) => void }) {
  const [open, setOpen] = useState(false);
  const first = items[0];
  const grouped = !!taskSummary || items.length > 1;
  const { title, running, failures, interrupted, showCallCount } = activitySummary(items, taskSummary);
  let callIndex = 0;
  const Icon = running ? LoaderCircle : interrupted ? CircleStop : taskSummary ? Wrench : first.webSearch ? Globe : activityIcons[first.activity ?? "tool"];
  return <div className={`agent-activity-block${onReviewChanges ? " has-footer" : ""}`}>
    <details className="agent-activity-row" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>
        <Icon className={running ? "agent-spinner" : undefined} aria-hidden="true" />
        <span className="agent-activity-title" role={first.activity === "model" ? "status" : undefined} title={title}>{title}</span>
        {showCallCount && <span className="agent-call-count">· {items.length} calls</span>}
        {failures > 0 && <span className="agent-activity-failed">· {failures} failed</span>}
        {interrupted && <small>Stopped</small>}
        <ChevronRight className="agent-disclosure" aria-hidden="true" />
      </summary>
      {open && <div className="agent-activity-details">{items.map(item => item.kind === "assistant"
        ? <div className="agent-message" key={item.id}><AgentMarkdown text={item.text} onOpenFile={onOpenFile} onOpenUrl={url => onOpenSource(researchCitation(url, []))} /></div>
        : <ActivityDetails loadImageView={loadImageView} key={item.id} item={item} index={grouped ? callIndex++ : undefined} onOpenFile={onOpenFile} />
      )}</div>}
    </details>
    {!grouped && <FileChanges item={first} onOpenFile={onOpenFile} />}
    {onReviewChanges && <AgentResponseFooter onReviewChanges={onReviewChanges} />}
  </div>;
}
type MessageActions = { research?: boolean; loadTokenUsage?: LoadResearchTokenUsage; loadSourceTokenUsage?: LoadResearchTokenUsage; onBranch: (item: AgentItem) => void; branchDisabled: boolean; onError: (message: string) => void };
const AgentMessage = memo(function AgentMessage({ item, running, directionBoard, evidence, onOpenSource, onReviewChanges, onOpenFile, ...actions }: { item: AgentItem; running: boolean; directionBoard?: DirectionBoardLink; evidence?: EvidenceFooter; onOpenSource: (source: ResearchSource) => void; onReviewChanges?: () => void; onOpenFile: (path: string) => void } & MessageActions) {
  return <article className={`agent-message agent-message-${item.kind} has-footer`}>
    <span className="chat-sr-only">{item.kind === "user" ? "You" : "Agent"}</span>
    <div className="agent-message-body">{item.kind === "user" ? <>{item.text && <p><MentionText text={item.text} /></p>}{!!item.images?.length && <AgentMessageImages images={item.images} />}{item.delivery === "failed" && <small className="agent-message-state">Couldn’t send this prompt.</small>}{item.delivery === "cancelled" && <small className="agent-message-state">Stopped</small>}</> : <AgentMarkdown directionBoard={directionBoard} text={item.text} onOpenFile={onOpenFile} onOpenUrl={url => onOpenSource(researchCitation(url, evidence?.sources ?? []))} />}</div>
    {evidence && <ResearchEvidenceFooter evidence={evidence} onOpenSource={onOpenSource} />}
    <AgentResponseFooter onReviewChanges={onReviewChanges}><AgentMessageActions item={item} actionsHidden={running} {...actions} /></AgentResponseFooter>
  </article>;
});
export function AgentWorking({ items, preparing, waiting, provider, progress }: { items: AgentItem[]; preparing: boolean; waiting: boolean; provider: string; progress?: AgentProgress | null }) {
  const status = useAgentProgress(progress, provider, waiting, preparing, items);
  const Icon = waiting ? CirclePause : LoaderCircle;
  const elapsed = status.elapsed < 60 ? `${status.elapsed}s` : `${Math.floor(status.elapsed / 60)}m ${status.elapsed % 60}s`;
  return <div className="agent-working">
    <Icon className={waiting ? "" : "agent-spinner"} aria-hidden="true" />
    <div className="agent-progress-copy">
      <div className="agent-progress-line"><span role="status" aria-live="polite">{status.label}</span><span className="agent-progress-time" aria-hidden="true"> · {elapsed}</span></div>
      {status.lastAction && <small className="agent-progress-last" title={status.lastAction}>Last action: {status.lastAction}</small>}
    </div>
  </div>;
}

type ResponseContent = { loadImageView?: LoadImageView; afterItem?: (item: AgentItem) => ReactNode; directionBoardFor?: (item: AgentItem) => DirectionBoardLink | undefined; onOpenSource: (source: ResearchSource) => void; onOpenFile: (path: string) => void };
function ContinuousResponse({ id, items, running, awaitingAnswer, breakAfter, afterItem, directionBoardFor, onOpenSource, onOpenFile, loadImageView, ...actions }: { id: string; items: AgentItem[]; running: boolean; awaitingAnswer: boolean; breakAfter?: ReadonlySet<string> } & ResponseContent & MessageActions) {
  const [toolsExpanded, setToolsExpanded] = useState(running);
  useEffect(() => setToolsExpanded(running), [running]);
  const entries = groupActivities(items, breakAfter);
  if (!entries.length) return null;
  const calls = items.filter(item => item.kind === "activity" && item.activity !== "thinking" && item.activity !== "compaction");
  const failures = toolsExpanded ? 0 : calls.filter(isActivityFailed).length;
  const messages = items.filter(item => item.kind === 'assistant' && item.text);
  const last = messages[messages.length - 1];
  const complete = last && last.phase !== 'commentary' && !running && !awaitingAnswer;
  const response = last ? { ...last, text: messages.map(item => item.text).join('\n\n') } : undefined;
  const evidence = response ? researchFooters([...items.map(item => ({ ...item, turnId: id })), { ...response, turnId: id }]).get(response.id) : undefined;
  return <article className="agent-message agent-message-assistant agent-continuous-response">
    <span className="chat-sr-only">Agent</span>
    {calls.length > 0 && <button type="button" className="agent-tools-toggle" aria-expanded={toolsExpanded}
      title={toolsExpanded ? "Collapse all tool calls" : "Expand all tool calls"} onClick={() => setToolsExpanded(value => !value)}>
      <Wrench aria-hidden="true" />
      <span>{calls.length} {calls.length === 1 ? "tool call" : "tool calls"}</span>
      {failures > 0 && <span className="agent-activity-failed">· {failures} failed</span>}
      <ChevronRight className="agent-disclosure" aria-hidden="true" />
    </button>}
    <div className="agent-response-content">{entries.map(entry => {
      const item = entry.items[0];
      return <Fragment key={entry.id}>
        {item.kind === "activity" && !isThinkingPlaceholder(item) && <AgentActivity loadImageView={loadImageView} onOpenSource={onOpenSource} items={entry.items} onOpenFile={onOpenFile} />}
        {item.kind === "assistant" && item.text && <div className="agent-message-body"><AgentMarkdown text={item.text} directionBoard={directionBoardFor?.(item)} onOpenFile={onOpenFile} onOpenUrl={url => onOpenSource(researchCitation(url, evidence?.sources ?? []))} /></div>}
        {afterItem?.(entry.items[entry.items.length - 1])}
      </Fragment>;
    })}</div>
    {complete && evidence && <ResearchEvidenceFooter evidence={evidence} onOpenSource={onOpenSource} />}
    {complete && response && <AgentResponseFooter><AgentMessageActions item={response} actionsHidden={running} {...actions} /></AgentResponseFooter>}
  </article>;
}
export default function AgentMessages({ items, busy, afterItem, directionBoardFor, hiddenMessageIds, breakAfter, continuous = false, pendingQuestionAnchors, research = false, onOpenSource, onReviewChanges, onOpenFile, loadImageView, ...actions }: { items: AgentItem[]; busy: boolean; hiddenMessageIds?: ReadonlySet<string>; breakAfter?: ReadonlySet<string>; continuous?: boolean; pendingQuestionAnchors?: ReadonlySet<string>; research?: boolean; onReviewChanges?: () => void } & ResponseContent & MessageActions) {
  const entries = useMemo(() => {
    if (continuous) return [];
    const rows = groupActivities(items, breakAfter).filter(({ id, items: [first] }) =>
      !hiddenMessageIds?.has(id) && !isThinkingPlaceholder(first) && (first.kind !== "assistant" || first.text)
    );
    return research ? rows : completedTasks(rows, busy);
  }, [items, continuous, hiddenMessageIds, breakAfter, research, busy]);
  const evidence = useMemo(() => research && !continuous ? researchFooters(items) : new Map<string, EvidenceFooter>(), [items, research, continuous]);
  if (continuous) {
    const groups = designResponseGroups(items, hiddenMessageIds ?? new Set());
    const lastPrompt = groups.map(group => group.kind).lastIndexOf("user");
    const taskPrompt = groups.map(group => group.kind === "user" && !group.items[0].followUp).lastIndexOf(true);
    return <>{groups.map((group, index) => {
      const running = busy && index >= (group.kind === "user" ? lastPrompt : taskPrompt);
      return group.kind === "user"
        ? <Fragment key={group.id}><AgentMessage onOpenSource={onOpenSource} item={group.items[0]} research={research} onOpenFile={onOpenFile} running={running} {...actions} />{afterItem?.(group.items[0])}</Fragment>
        : <ContinuousResponse loadImageView={loadImageView} key={group.id} id={group.id} items={group.items} breakAfter={breakAfter} running={running} awaitingAnswer={group.items.some(item => pendingQuestionAnchors?.has(item.id))} afterItem={afterItem} directionBoardFor={directionBoardFor} onOpenSource={onOpenSource} onOpenFile={onOpenFile} research={research} {...actions} />;
    })}</>;
  }
  const lastPrompt = entries.map(entry => entry.items[0].kind).lastIndexOf("user");
  const lastResponse = entries.filter(entry => entry.items[0].kind !== "user").pop()?.id;
  return <>{entries.map((entry, index) => {
    const item = entry.items[0];
    const running = busy && index >= lastPrompt;
    if (item.delegated && item.assignment) return <div key={entry.id} className="agent-assignment">{item.assignment}</div>;
    const review = entry.id === lastResponse ? onReviewChanges : undefined;
    return <Fragment key={entry.id}>
      {entry.taskSummary || item.kind === "activity"
        ? <AgentActivity loadImageView={loadImageView} onOpenSource={onOpenSource} taskSummary={entry.taskSummary} items={entry.items} onOpenFile={onOpenFile} onReviewChanges={review} />
        : <AgentMessage directionBoard={directionBoardFor?.(item)} research={research} onOpenSource={onOpenSource} onOpenFile={onOpenFile} item={item} evidence={running ? undefined : evidence.get(entry.id)} running={running} {...actions} onReviewChanges={review} />}
      {item.assignment && <div className="agent-assignment">{item.assignment}</div>}
      {afterItem?.(entry.items[entry.items.length - 1])}
    </Fragment>;
  })}</>;
}
