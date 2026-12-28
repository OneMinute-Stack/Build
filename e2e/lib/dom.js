// Runs inside Build's own pages. Finds controls the way a person (or a screen
// reader) would, and refuses to touch anything hidden, disabled or covered.
(request => {
  const text = element => (element.innerText ?? element.textContent ?? '').replace(/\s+/g, ' ').trim();
  const visible = element => {
    if (!element.isConnected) return false;
    const box = element.getBoundingClientRect(), style = getComputedStyle(element);
    return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && !element.closest('[inert]');
  };
  const byId = ids => (ids ?? '').split(/\s+/).map(id => document.getElementById(id)).filter(Boolean).map(text).join(' ');
  const nameOf = element => (element.getAttribute('aria-label') || byId(element.getAttribute('aria-labelledby'))
    || (element.labels?.length ? [...element.labels].map(text).join(' ') : '') || (element.tagName === 'IMG' ? element.alt : '')
    || (/^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName) ? '' : text(element)) || element.title || element.getAttribute('placeholder')
    || element.getAttribute('data-placeholder') || '').replace(/\s+/g, ' ').trim();
  const roles = {
    button: 'button:not([role]),[role=button],summary', link: 'a[href],[role=link]', tab: '[role=tab]', dialog: 'dialog[open],[role=dialog],[role=alertdialog]',
    textbox: 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]),textarea,[contenteditable=true],[role=textbox],[role=searchbox],[role=combobox]',
    checkbox: 'input[type=checkbox],[role=checkbox]', switch: '[role=switch]', radio: 'input[type=radio],[role=radio]', menuitem: '[role^=menuitem]',
    option: '[role=option],option', combobox: 'select,[role=combobox]', slider: 'input[type=range],[role=slider]', treeitem: '[role=treeitem]',
    navigation: 'nav,[role=navigation]', region: 'section:not([role]),aside:not([role]),main,[role=region]', group: '[role=group],fieldset', toolbar: '[role=toolbar]', tree: '[role=tree]', tablist: '[role=tablist]',
    heading: 'h1,h2,h3,h4,h5,h6,[role=heading]', status: '[role=status],[role=alert]', image: 'img,[role=img]',
  };
  const same = (value, wanted, exact) => wanted && typeof wanted === 'object' ? new RegExp(wanted.source, wanted.flags).test(value)
    : exact === false ? value.toLowerCase().includes(wanted.toLowerCase()) : value === wanted;
  function find(query) {
    let scope = [document];
    if (query.within) {
      scope = find(query.within);
      if (!scope.length) return [];
    }
    const selector = query.css ?? (query.role ? roles[query.role] ?? `[role=${query.role}]` : '*');
    let found = [...new Set(scope.flatMap(parent => [...parent.querySelectorAll(selector)]))];
    if (query.name !== undefined) found = found.filter(element => same(nameOf(element), query.name, query.exact));
    if (query.text !== undefined) {
      found = found.filter(element => same(text(element), query.text, query.exact ?? false));
      // Keep the innermost matches, not every ancestor.
      if (!query.css && !query.role) found = found.filter(element => !found.some(other => other !== element && element.contains(other)));
    }
    if (!query.hidden) found = found.filter(visible);
    return query.nth === undefined ? found : found.slice(query.nth, query.nth + 1 || undefined);
  }
  const describe = element => `<${element.tagName.toLowerCase()}${element.id ? '#' + element.id : ''}${element.getAttribute('role') ? ' role=' + element.getAttribute('role') : ''}> “${nameOf(element).slice(0, 80)}”`;
  function one(query) {
    const found = find(query);
    if (!found.length) throw Error('Not found');
    if (found.length > 1) throw Error(`${found.length} matches: ${found.slice(0, 5).map(describe).join(', ')}`);
    return found[0];
  }
  // Older engines report positions inside CSS zoom without applying it.
  function place(element) {
    const box = element.getBoundingClientRect();
    let zoom = 1;
    if (element.currentCSSZoom === undefined) for (let parent = element; parent; parent = parent.parentElement) zoom *= Number(getComputedStyle(parent).zoom) || 1;
    return { left: box.left * zoom, top: box.top * zoom, width: box.width * zoom, height: box.height * zoom };
  }
  function target(query) {
    const element = one(query);
    if (element.disabled || element.getAttribute('aria-disabled') === 'true') throw Error(`${describe(element)} is disabled`);
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const box = place(element);
    const at = query.at ?? [.5, .5];
    const x = box.left + box.width * at[0], y = box.top + box.height * at[1];
    const top = document.elementFromPoint(x, y);
    if (!top) throw Error(`${describe(element)} is outside the window`);
    if (!element.contains(top) && !top.contains(element) && ![...(element.labels ?? [])].some(label => label.contains(top)))
      throw Error(`${describe(element)} is covered by ${describe(top)}`);
    return { element, hit: element.contains(top) ? top : element, x, y };
  }
  // Hovering or pressing may redraw the page. A mouse then meets the new element.
  const under = (hit, x, y) => hit.isConnected ? hit : document.elementFromPoint(x, y) ?? document.body;
  const pointer = (type, x, y, extra = {}) => {
    const Kind = type.startsWith('pointer') ? PointerEvent : type === 'wheel' ? WheelEvent : MouseEvent;
    return new Kind(type, { bubbles: !/enter|leave/.test(type), cancelable: true, composed: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y,
      pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 0, detail: 1, ...extra });
  };
  function hover(element, x, y, extra) {
    for (const type of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']) element.dispatchEvent(pointer(type, x, y, extra));
  }
  const focusable = 'a[href],button,input,select,textarea,summary,[tabindex],[contenteditable=true]';
  function press(element, x, y, extra = {}) {
    const down = { buttons: extra.button === 2 ? 2 : 1, ...extra };
    element.dispatchEvent(pointer('pointerdown', x, y, down));
    if (element.dispatchEvent(pointer('mousedown', x, y, down))) {
      const receiver = element.closest(focusable);
      if (receiver) receiver.focus({ preventScroll: true }); else document.activeElement?.blur?.();
    }
  }
  function release(element, x, y, extra = {}) {
    element.dispatchEvent(pointer('pointerup', x, y, extra));
    element.dispatchEvent(pointer('mouseup', x, y, extra));
  }
  const codes = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, PageUp: 33, PageDown: 34, ' ': 32, F2: 113, F12: 123 };
  function key(type, name, modifiers) {
    const code = name.length === 1 && name !== ' ' ? /[a-z]/i.test(name) ? 'Key' + name.toUpperCase() : /\d/.test(name) ? 'Digit' + name : name : name === ' ' ? 'Space' : name;
    const event = new KeyboardEvent(type, { key: name, code, bubbles: true, cancelable: true, composed: true, view: window, ...modifiers });
    const number = codes[name] ?? name.toUpperCase().charCodeAt(0);
    for (const field of ['keyCode', 'which']) Object.defineProperty(event, field, { get: () => number });
    return event;
  }
  const set = (element, value) => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value);
    element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const receiver = () => (window.__captured?.isConnected && window.__captured) || (document.elementFromPoint(request.x, request.y) ?? document.body);
  const actions = {
    count: () => find(request.query).length,
    describe: () => find(request.query).slice(0, 20).map(describe),
    text: () => text(one(request.query)),
    texts: () => find(request.query).map(text),
    names: () => find(request.query).map(nameOf),
    value: () => one(request.query).value ?? text(one(request.query)),
    attribute: () => one(request.query).getAttribute(request.name),
    state: () => { const element = one(request.query); return { checked: element.checked ?? element.getAttribute('aria-checked') === 'true', disabled: !!element.disabled || element.getAttribute('aria-disabled') === 'true', selected: element.getAttribute('aria-selected') === 'true', expanded: element.getAttribute('aria-expanded') === 'true', pressed: element.getAttribute('aria-pressed') === 'true', focused: element === document.activeElement || element.contains(document.activeElement) }; },
    box: () => { const { x, y, width, height } = one(request.query).getBoundingClientRect(); return { x, y, width, height }; },
    hover: () => { const { hit, x, y } = target(request.query); hover(hit, x, y); },
    click: () => {
      const { element, hit, x, y } = target(request.query), extra = request.modifiers ?? {};
      hover(hit, x, y, extra);
      for (let detail = 1; detail <= (request.count ?? 1); detail++) {
        press(under(hit, x, y), x, y, { ...extra, detail }); release(under(hit, x, y), x, y, { ...extra, detail });
        const receiver = hit.isConnected ? hit : element;
        receiver.dispatchEvent(pointer('click', x, y, { ...extra, detail }));
        if (detail === 2) receiver.dispatchEvent(pointer('dblclick', x, y, { ...extra, detail }));
      }
    },
    menu: () => { const { hit, x, y } = target(request.query); hover(hit, x, y); press(under(hit, x, y), x, y, { button: 2 }); release(under(hit, x, y), x, y, { button: 2 }); under(hit, x, y).dispatchEvent(pointer('contextmenu', x, y, { button: 2 })); },
    down: () => {
      // Browsers only capture real pointers, so keep track of who asked for this one.
      if (!Element.prototype.setPointerCapture.e2e) {
        Element.prototype.setPointerCapture = Object.assign(function () { window.__captured = this; }, { e2e: true });
        Element.prototype.hasPointerCapture = function () { return window.__captured === this; };
        Element.prototype.releasePointerCapture = function () { if (window.__captured === this) { window.__captured = null; this.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, pointerId: 1 })); } };
      }
      const { hit, x, y } = target(request.query); hover(hit, x, y); press(under(hit, x, y), x, y); return { x, y };
    },
    move: () => hover(receiver(), request.x, request.y, { buttons: 1 }),
    up: () => {
      const element = receiver();
      release(element, request.x, request.y);
      window.__captured?.releasePointerCapture(1);
      element.dispatchEvent(pointer('click', request.x, request.y));
    },
    fill: () => {
      const { element } = target(request.query);
      element.focus({ preventScroll: true });
      if ('value' in element && !element.isContentEditable) set(element, request.value);
      else { document.execCommand('selectAll'); document.execCommand('insertText', false, request.value); }
    },
    select: () => {
      const { element } = target(request.query), option = [...element.options].find(option => option.value === request.value || text(option) === request.value || option.label === request.value);
      if (!option) throw Error(`No option “${request.value}”: ${[...element.options].map(option => option.label).join(', ')}`);
      set(element, option.value);
    },
    type: () => {
      const element = document.activeElement;
      if (!element || element === document.body) throw Error('Nothing is focused');
      document.execCommand('insertText', false, request.value);
    },
    focus: () => {
      // Keyboard focus can reveal controls hidden behind a row's hover label.
      const element = one(request.query);
      if (element.disabled || element.getAttribute('aria-disabled') === 'true') throw Error('Control is disabled');
      element.focus();
      if (document.activeElement !== element) throw Error('Control did not take focus');
    },
    press: () => {
      if (request.query) target(request.query).element.focus({ preventScroll: true });
      const element = document.activeElement ?? document.body, modifiers = request.modifiers ?? {};
      const proceed = element.dispatchEvent(key('keydown', request.key, modifiers));
      // Browsers perform these defaults only for real keys, so do them here.
      if (proceed && !Object.values(modifiers).some(Boolean)) {
        if (request.key === 'Enter' && element.matches('input')) element.form?.requestSubmit();
        else if ((request.key === 'Enter' || request.key === ' ') && element.matches('button,summary,a[href]')) element.click();
        else if (request.key === ' ' && element.matches('input[type=checkbox],input[type=radio]')) element.click();
        else if (request.key === 'Escape') {
          // An inert dialog at showModal() time can leave focus on the body.
          const dialog = element.closest('dialog[open]') ?? [...document.querySelectorAll('dialog:modal')].at(-1);
          if (dialog?.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
        }
        else if (request.key === 'Backspace' && element.matches('input,textarea,[contenteditable=true]')) document.execCommand('delete');
      }
      if (element.isConnected) element.dispatchEvent(key('keyup', request.key, modifiers));
    },
    drop: () => {
      // Files dragged or pasted into the page.
      const { hit, x, y } = target(request.query), data = new DataTransfer();
      for (const file of request.files ?? []) data.items.add(new File([Uint8Array.from(atob(file.data), c => c.charCodeAt(0))], file.name, { type: file.type }));
      for (const [type, value] of Object.entries(request.data ?? {})) data.setData(type, value);
      if (request.paste) hit.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
      else for (const type of ['dragenter', 'dragover', 'drop']) hit.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: data }));
    },
    outline: () => {
      const lines = [];
      const walk = (element, depth) => {
        if (!(element instanceof HTMLElement || element instanceof SVGElement) || !visible(element) && element.children.length === 0) return;
        const role = Object.keys(roles).find(role => element.matches(roles[role])), shown = visible(element);
        const own = [...element.childNodes].filter(node => node.nodeType === 3).map(node => node.data.trim()).join(' ').trim();
        const label = element.getAttribute('aria-label');
        let next = depth;
        if (shown && (role || label || own)) { lines.push('  '.repeat(depth) + (role ?? element.tagName.toLowerCase()) + (role || label ? ` "${nameOf(element).slice(0, 90)}"` : '') + (own && !role ? ` : ${own.slice(0, 120)}` : '') + (element.disabled ? ' (disabled)' : '')); next++; }
        if (role !== 'button' && role !== 'option' && element.tagName !== 'svg') for (const child of element.children) walk(child, next);
      };
      walk(document.body, 0);
      return lines.join('\n').slice(0, 24000);
    },
  };
  try { return { value: actions[request.action]() ?? null }; }
  catch (error) { return { error: error.message }; }
})
