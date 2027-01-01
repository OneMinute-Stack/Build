import { useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { artifactRevision, integer, readArtifact, record, spliceDocument, text, type ArtifactStore, type ResearchToolHandler } from '../services/researchAI/artifacts';
import type { ResearchBoard } from '../services/research';
import { templateReference } from '../services/researchAI/templateReference';
import { askedByUser, codingSessionUrl, startCodingTool, type StartCodingSession } from '../services/researchAI/codingSession';

export function useResearchTools(workspace: string, store: ArtifactStore, ready: boolean, startCodingSession: StartCodingSession): ResearchToolHandler {
  const current = useRef({ store, ready }); current.current = { store, ready };
  return async (name, value, context) => {
    const args = record(value), state = current.current;
    const check = () => { context.signal.throwIfAborted(); if (!state.ready) throw new Error('Research boards are still loading.'); };
    check();
    if (name === startCodingTool) {
      const prompt = text(args.prompt, 30000).trim(), agent = args.agent;
      if (!prompt) throw new Error('The Coding Agent needs a complete prompt.');
      if (agent !== undefined && agent !== 'codex' && agent !== 'claude') throw new Error('Choose codex or claude, or omit agent.');
      if (!askedByUser(text(args.request, 500), context.userText)) throw new Error('Not sent. Only the user can ask for a coding session. Set request to the exact words of their latest message that ask for it. If they did not ask, do not call this tool.');
      const sessionUrl = codingSessionUrl(await startCodingSession(prompt, agent, context.signal));
      return { started: true, sessionUrl, instruction: `The Coding Agent is working in its own session. Tell the user in one or two short sentences that you sent it, and add this exact Markdown link: [Open the coding session](${sessionUrl}). Do not repeat the prompt or ask the user to copy it. You cannot see the progress or the result, and the session may ask the user for approvals. For changes to the same work, the user continues in that session.` };
    }
    if (name === 'research_youtube_transcript') {
      const result = await invoke(name, { workspace, url: text(args.url, 2000), language: args.language === undefined ? undefined : text(args.language, 35) || undefined,
        offset: integer(args.offset), limit: integer(args.limit, 100, 200), query: args.query === undefined ? undefined : text(args.query, 300) });
      check();
      return result;
    }
    if (name === 'research_find_evidence' || name === 'research_save_evidence') {
      const result = await invoke(name, name === 'research_find_evidence'
        ? { workspace, query: text(args.query, 300) }
        : { workspace, evidence: args });
      check();
      return result;
    }
    if (name === 'research_list_artifacts') {
      const boards = args.templatesOnly === true ? await invoke<ResearchBoard[]>('research_list', { workspace, hydrateImages: false, templatesOnly: true }) : state.store.getBoards().filter(board => board.kind !== 'references' && board.kind !== 'template');
      check();
      const offset = integer(args.offset), page = boards.slice(offset, offset + 50);
      return { activeBoardId: state.store.getBoards().find(board => board.id === context.boardId)?.id ?? state.store.active(), templates: args.templatesOnly === true, boards: page.map(({ id, name }) => ({ id, name })), nextOffset: offset + page.length < boards.length ? offset + page.length : null };
    }
    if (name === 'research_read_project_file') {
      const path = text(args.path, 1000);
      if (!path || /(^|[\\/])(\.env(?:\..*)?|\.git|\.aws|\.ssh|auth\.json|credentials(?:\..*)?|secrets?(?:\..*)?)([\\/]|$)/i.test(path) || /\.(pem|key|p12)$/i.test(path)) throw new Error('Secret and credential files are not available to Research AI.');
      const document = await invoke<{ content: string }>('workspace_read', { workspace, path });
      check();
      const lines = document.content.split('\n'), offset = integer(args.offset), limit = integer(args.limit, 100, 200);
      const content = lines.slice(offset, offset + limit).join('\n');
      return { path, offset, totalLines: lines.length, content: content.slice(0, 24000), truncated: content.length > 24000, nextOffset: offset + limit < lines.length ? offset + limit : null };
    }
    if (name === 'research_create_board') {
      const name = text(args.name, 120).trim();
      if (!name) throw new Error('A board name is required.');
      const id = state.store.create(name);
      if (!await state.store.flush()) throw new Error('The board was created locally, but could not be saved. Do not create a duplicate.');
      return { boardId: id, name, saved: true };
    }
    if (!['research_read_artifact', 'research_edit_document', 'research_edit_canvas', 'research_import_image'].includes(name)) throw new Error('Unknown Research AI tool.');
    if (args.template && name !== 'research_read_artifact') throw new Error('Templates are read-only design references. Edit a research board instead.');
    const boards = name === 'research_read_artifact' && args.template === true ? await invoke<ResearchBoard[]>('research_list', { workspace, hydrateImages: false, templatesOnly: true }) : state.store.getBoards().filter(board => board.kind !== 'references' && board.kind !== 'template');
    check();
    if (typeof args.boardId !== 'string' || !args.boardId.trim() || args.boardId.length > 100) {
      throw new Error('Missing or invalid boardId. Build tool results in exec can be JSON strings. Parse the saved research_create_board result before reading boardId: const board = typeof result === "string" ? JSON.parse(result) : result; use board.boardId. If that result is unavailable, use research_list_artifacts to recover the existing board ID. Do not create another board or repeat this call with an undefined boardId. No edit was applied.');
    }
    const id = args.boardId, board = boards.find(board => board.id === id);
    if (!board) throw new Error('Research board not found. List available boards first.');
    const kind = name === 'research_edit_document' ? 'document' : ['research_edit_canvas', 'research_import_image'].includes(name) ? 'canvas' : args.artifact;
    if (kind !== 'document' && kind !== 'canvas') throw new Error('Choose Document or Canvas.');
    if (name === 'research_read_artifact') {
      const offset = integer(args.offset);
      const result = await readArtifact(board, kind, offset, Math.max(1, Math.min(integer(args.limit, 20, Number.MAX_SAFE_INTEGER), 50)));
      return args.template === true && kind === 'canvas' && offset === 0 ? { ...result, designReference: templateReference(board) } : result;
    }
    if (typeof args.revision !== 'string' || !args.revision) throw new Error('Missing revision. Parse the research_read_artifact result if it is a JSON string, then pass its revision.');
    if (args.revision !== await artifactRevision(board, kind)) throw new Error('The artifact has changed. Read it again before editing.');
    let next;
    if (kind === 'document') next = spliceDocument(board, args);
    else {
      const styles = getComputedStyle(document.querySelector('.workspace') ?? document.documentElement);
      const colors = { text: styles.getPropertyValue('--ws-bg').trim(), border: styles.getPropertyValue('--ws-muted').trim(), surface: styles.getPropertyValue('--ws-raised').trim(), surfaceBorder: styles.getPropertyValue('--ws-border').trim() };
      if (name === 'research_import_image') {
        const { importCanvasImage } = await import('../services/researchAI/canvasImage');
        next = await importCanvasImage(board, args, colors, context.signal);
      } else {
        const { editCanvas } = await import('../services/researchAI/canvas');
        next = editCanvas(board, args, colors);
      }
    }
    check();
    const latest = state.store.getBoards().find(item => item.id === id);
    if (!latest || (latest !== board && args.revision !== await artifactRevision(latest, kind)) ||
        state.store.getBoards().find(item => item.id === id) !== latest) throw new Error('The board changed while preparing the edit. Read it again.');
    check();
    // Image downloads can outlive pan/zoom or edits in the other artifact.
    // Rebase only when the target content is unchanged, preserving those updates.
    next = kind === 'document' ? { ...latest, document: next.document } : { ...latest, canvas: {
      ...next.canvas!, appState: latest.canvas?.appState ?? next.canvas!.appState,
    } };
    state.store.update(next);
    if (!await state.store.flush()) throw new Error('The change is visible locally, but could not be saved. Do not repeat the edit; report the save failure.');
    return { boardId: id, artifact: kind, saved: true, revision: await artifactRevision(next, kind) };
  };
}
