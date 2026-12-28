// Installed at document start only in dedicated preview tabs. No IDE IPC.
(() => {
  if (self !== top || !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return;
  const errors = [];
  const record = (kind, message) => {
    errors.push({ kind, message: String(message).slice(0, 500) });
    if (errors.length > 20) errors.shift();
  };
  const onError = event => record('error', event.message || 'Resource load failed');
  const onRejection = event => record('rejection', event.reason?.message || event.reason);
  addEventListener('error', onError, true);
  addEventListener('unhandledrejection', onRejection);
  const original = console.error;
  const report = console.error = function (...args) {
    try { record('console.error', args.slice(0, 5).map(v => typeof v === 'object' ? v?.message || '[object]' : String(v)).join(' ')); } catch {}
    return original.apply(this, args);
  };
  const refs = new Map();
  const state = {
    errors, refs, next: 0, page: Math.random().toString(36).slice(2, 9),
    stop() {
      state.stopped = true;
      state.overlay?.remove();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
      if (window.requestAnimationFrame === requestFrame) window.requestAnimationFrame = request;
      if (window.cancelAnimationFrame === cancelFrame) window.cancelAnimationFrame = cancel;
      removeEventListener('error', onError, true);
      removeEventListener('unhandledrejection', onRejection);
      if (console.error === report) console.error = original;
      refs.clear();
      errors.length = 0;
    },
  };
  Object.defineProperty(window, '__buildPreview', { value: state });

  // WebKit can pause animation frames even with timer throttling disabled.
  // Keep native scheduling in front and advance pending callbacks only while
  // hidden, including frames queued just before the user switched away.
  const request = window.requestAnimationFrame, cancel = window.cancelAnimationFrame;
  const frames = new Map();
  let timer;
  const schedule = () => {
    if (timer || !document.hidden || !frames.size || state.stopped) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (!document.hidden) return;
      const time = performance.now();
      for (const [id, callback] of [...frames]) {
        if (!frames.delete(id)) continue;
        cancel.call(window, id);
        try { callback(time); } catch (error) { reportError(error); }
      }
    }, 33);
  };
  const requestFrame = window.requestAnimationFrame = callback => {
    const id = request.call(window, time => {
      if (frames.delete(id)) callback(time);
    });
    frames.set(id, callback);
    schedule();
    return id;
  };
  const cancelFrame = window.cancelAnimationFrame = id => {
    frames.delete(id);
    cancel.call(window, id);
  };
  document.addEventListener('visibilitychange', schedule);
})();
