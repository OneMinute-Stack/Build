import { PassThrough } from 'node:stream';

// Keep one SDK input stream open for the active query. A separate streamInput()
// call would close the CLI's stdin when its own iterator finishes.
export function claudeInput(sessionId, turnId, settings = {}) {
  const stream = new PassThrough({ objectMode: true });
  const pending = new Set();
  let busy = false;
  let backgroundShell = false;
  let idleCleanup;
  function send(uuid, content) {
    stream.write({ type: 'user', uuid, session_id: sessionId, parent_tool_use_id: null,
      message: { role: 'user', content } });
  }
  return {
    stream,
    get busy() { return busy; },
    get turnId() { return turnId; },
    start(content, id = turnId) {
      if (busy || !stream.writable) throw new Error('Claude is no longer accepting a new turn.');
      clearTimeout(idleCleanup);
      idleCleanup = undefined;
      turnId = id;
      busy = true;
      send(turnId, content);
    },
    // A background shell keeps the CLI alive. Reuse its single transcript
    // writer only when the new prompt has the same execution restrictions.
    canResume(params) {
      return sessionId === params.sessionId && !busy && stream.writable &&
        ['mode', 'model', 'effort', 'fastMode', 'codingInstructions', 'denyNetwork']
          .every(key => params[key] === settings[key]);
    },
    system(message) {
      if (message.subtype === 'init') {
        clearTimeout(idleCleanup);
        idleCleanup = undefined;
        busy = true;
      }
      // The CLI removes the finished shell before starting its notification
      // turn. Closing stdin in between breaks both follow-ups and tool hooks.
      // Reclaim the idle process if the CLI skips that turn. This timer never
      // marks a turn complete or interrupts a live command.
      if (message.subtype === 'task_notification' && backgroundShell && !busy &&
          !message.ambient && !message.skip_transcript && message.status !== 'stopped') {
        clearTimeout(idleCleanup);
        idleCleanup = setTimeout(() => {
          idleCleanup = undefined;
          if (!busy && !backgroundShell) this.finish();
        }, 30_000);
        idleCleanup.unref();
      }
      if (message.subtype === 'background_tasks_changed') {
        backgroundShell = message.tasks.some(task => task.task_type === 'local_bash');
        if (!backgroundShell && !busy && !idleCleanup) this.finish();
      }
    },
    steer({ threadId, expectedTurnId, clientUserMessageId, input }) {
      if (!busy || !stream.writable || threadId !== sessionId || expectedTurnId !== turnId) {
        throw new Error('Claude is no longer working on this turn. Send your message again.');
      }
      pending.add(clientUserMessageId);
      send(clientUserMessageId, input);
      return { turnId };
    },
    result(message) {
      // Claude can dequeue the next prompt before reporting the previous result,
      // so queued_turn_count alone can be zero while a follow-up is in flight.
      const consumed = message.user_message_uuids ?? (message.user_message_uuid ? [message.user_message_uuid] : []);
      for (const id of consumed) pending.delete(id);
      busy = stream.writable && (message.queued_turn_count > 0 || !!(consumed.length && pending.size && !message.is_error));
      if (!busy) {
        pending.clear();
        if (!backgroundShell) this.finish();
      }
    },
    finish() { clearTimeout(idleCleanup); if (stream.writable) stream.end(); },
  };
}
