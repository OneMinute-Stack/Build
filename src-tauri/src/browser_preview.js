((origin, { action, target, value, dy }) => {
  if (self !== top || location.origin !== origin) return { error: 'Preview origin changed.' };
  const state = window.__buildPreview;
  if (state?.stopped) return { error: 'The user took over this page. Stop browser actions.' };
  if (!state?.overlay || !document.body || document.readyState === 'loading') return { pending: true };
  const visible = node => {
    if (!node?.isConnected || !node.getClientRects().length) return false;
    const style = getComputedStyle(node);
    return style.visibility === 'visible' && style.opacity !== '0';
  };
  const clean = text => text?.trim().replace(/\s+/gu, ' ').slice(0, 120) || undefined;
  const fieldValue = node => {
    if (!node.matches('input,textarea,select') || node.matches('input[type=password],input[type=file],input[type=hidden],input[type=radio],input[type=checkbox]')) return;
    const hint = [node.autocomplete, node.name, node.id, node.getAttribute('aria-label'), node.placeholder, node.labels?.[0]?.innerText].join(' ');
    if (/password|passwd|secret|token|one.time.code|\botp\b|cc-|card.?number|cvc|cvv|api.?key/i.test(hint)) return;
    return node.value.slice(0, 256);
  };
  const find = (selector, anyVisible = false) => {
    if (!selector || typeof selector !== 'string' || selector.length > 512) throw Error('Provide a ref or a CSS selector.');
    if (selector.startsWith('@')) {
      const node = state.refs.get(selector);
      if (!node?.isConnected) throw Error('Stale ref. Take a new snapshot.');
      if (anyVisible && !visible(node)) return;
      return node;
    }
    const nodes = document.querySelectorAll(selector);
    if (anyVisible) return Array.prototype.find.call(nodes, visible);
    if (nodes.length > 1) throw Error('Ambiguous target. Use a ref or a unique CSS selector.');
    return nodes[0];
  };
  try {
    if (action === 'console') return { errors: state.errors };
    if (action === 'scroll') {
      if (!Number.isInteger(dy) || Math.abs(dy) > 10000) throw Error('Provide dy between -10000 and 10000.');
      const node = target ? find(target) : window;
      if (!node) throw Error('Scroll target missing.');
      node.scrollBy({ top: dy, behavior: 'instant' });
      return { scrollTop: node === window ? window.scrollY : node.scrollTop };
    }
    if (action === 'click' || action === 'fill') {
      const node = find(target);
      if (!visible(node) || node.matches(':disabled,[aria-disabled=true],input[type=file]') || node.closest('[inert]')) {
        throw Error('Element missing, hidden or disabled. Take a new snapshot.');
      }
      node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const box = node.getBoundingClientRect();
      const clientX = box.left + box.width / 2, clientY = box.top + box.height / 2;
      const hit = document.elementFromPoint(clientX, clientY);
      if (!node.contains(hit)) throw Error('Element is covered. Inspect the page before retrying.');
      if (state.overlay.point(clientX, clientY)) return { pending: true };
      if (action === 'click') {
        const mouse = { bubbles: true, cancelable: true, composed: true, view: window,
          clientX, clientY, button: 0, detail: 1 };
        const pointer = { ...mouse, pointerId: 1, pointerType: 'mouse', isPrimary: true };
        // Cancelling pointerdown suppresses compatibility mouse events and
        // focus. Menu triggers often do this to keep focus inside the menu.
        const compatibility = hit.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1, pressure: 0.5 }));
        if (compatibility && hit.isConnected && hit.dispatchEvent(new MouseEvent('mousedown', { ...mouse, buttons: 1 }))) {
          node.focus({ preventScroll: true });
        }
        const up = hit.isConnected ? hit : node;
        if (up.isConnected) up.dispatchEvent(new PointerEvent('pointerup', pointer));
        if (compatibility && up.isConnected) up.dispatchEvent(new MouseEvent('mouseup', mouse));
        // Observe the click after page handlers, before Tauri's window-level
        // opener can consume target=_blank and try to open an external app.
        const link = up.closest('a[href]');
        const popup = link && (link.getAttribute('target') ?? document.querySelector('base[target]')?.target)?.toLowerCase() === '_blank';
        const click = new PointerEvent('click', pointer);
        let blocked = false;
        const preventPopup = event => {
          if (event !== click || event.defaultPrevented) return;
          event.preventDefault();
          blocked = true;
        };
        if (popup) document.addEventListener('click', preventPopup);
        try { if (up.isConnected) up.dispatchEvent(click); }
        finally { if (popup) document.removeEventListener('click', preventPopup); }
        if (blocked) return { clicked: target, notice: 'Pop-ups are blocked. Open the local destination directly.' };
        return { clicked: target };
      }
      if (typeof value !== 'string' || value.length > 4096 || node.readOnly ||
          !node.matches('textarea,select,input') || ['hidden','checkbox','radio','button','submit','reset','image','file'].includes(node.type)) {
        throw Error('Fill requires an editable text field or a select and a string value.');
      }
      node.focus({ preventScroll: true });
      // Use the native setter so controlled React fields observe the change.
      const prototype = node instanceof HTMLInputElement ? HTMLInputElement.prototype :
        node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLSelectElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(node, value);
      if (node.value !== value) throw Error('The field did not accept that value.');
      node.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
      return { filled: target };
    }
    if (action === 'wait') {
      if (!target && !value) throw Error('Provide target or text value to wait for.');
      if (target && !find(target, true)) return { pending: true };
      if (value && !document.body.innerText.includes(value)) return { pending: true };
    } else if (action !== 'snapshot') throw Error('Unknown action.');
    const elements = [];
    let elementsTruncated = false;
    state.refs.clear();
    const candidates = document.querySelectorAll('button,a[href],input,textarea,select,summary,[role],[tabindex],[contenteditable=true]');
    for (const node of candidates) {
      if (!visible(node)) continue;
      if (elements.length === 80) { elementsTruncated = true; break; }
      const ref = '@' + state.page + '-' + ++state.next;
      state.refs.set(ref, node);
      const label = node.getAttribute('aria-label') || node.labels?.[0]?.innerText || node.placeholder ||
        (node.tagName === 'SELECT' ? node.selectedOptions[0]?.text : node.tagName === 'TEXTAREA' ? '' : node.innerText) || node.title || node.name;
      const value = fieldValue(node);
      elements.push({ ref, role: clean(node.getAttribute('role') || (node.tagName === 'INPUT' ? node.type : node.localName)),
        value, valueTruncated: value !== undefined && node.value.length > value.length || undefined,
        label: clean(label), disabled: node.matches(':disabled,[aria-disabled=true]') || undefined,
        checked: node.matches('input[type=checkbox],input[type=radio]') ? node.checked : undefined,
        options: node.tagName === 'SELECT' ? Array.from(node.options).slice(0, 12).map(o => clean(o.value)) : undefined });
    }
    const text = document.body.innerText;
    return { url: location.href.slice(0, 2048), title: clean(document.title), viewport: { width: innerWidth, height: innerHeight, scrollY },
      text: text.slice(0, 8000), elements, truncated: text.length > 8000 || elementsTruncated || undefined,
      textTruncated: text.length > 8000 || undefined, elementsTruncated: elementsTruncated || undefined, errors: state.errors.slice(-5) };
  } catch (error) { return { error: String(error.message || error).slice(0, 500) }; }
})
