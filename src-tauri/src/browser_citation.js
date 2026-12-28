(request => {
  // Text Fragments have no match-result API and use case/accent-insensitive
  // matching. Verify an exact, unique visible passage before native range paint.
  const normalize = value => value.replace(/\s+/gu, ' ').trim();
  const page = new URL(location.href); page.hash = '';
  const expected = new URL(request.url); expected.hash = '';
  if (window !== window.top || page.href !== expected.href) return { status: 'different-page' };
  const quote = normalize(request.passage || '');
  if (!quote || quote.length > 1000 || !document.body) return { status: 'missing' };
  const stateKey = '__oneminuteCitation';
  window[stateKey]?.clear?.();
  const excluded = 'script,style,noscript,textarea,input,select,option,[hidden],[inert],[aria-hidden="true"]';
  const visible = element => {
    for (let node = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility) || Number(style.opacity) === 0) return false;
    }
    return true;
  };
  const block = element => {
    while (element !== document.body && ['inline', 'contents'].includes(getComputedStyle(element).display)) element = element.parentElement;
    return element;
  };
  const segments = [];
  let segment, count = 0, length = 0;
  const started = performance.now();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (++count > 30000 || performance.now() - started > 100) return { status: 'limit' };
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.tagName === 'BR' && segment && !node.closest(excluded) && visible(node)) segment.raw += ' ';
      continue;
    }
    if (!node.data || node.parentElement.closest(excluded) || !visible(node.parentElement)) continue;
    const owner = block(node.parentElement);
    if (!segment || owner !== segment.owner) { segment = { owner, raw: '', parts: [] }; segments.push(segment); }
    segment.parts.push({ node, start: segment.raw.length, end: segment.raw.length + node.data.length });
    segment.raw += node.data;
    length += node.data.length;
    if (length > 500000) return { status: 'limit' };
  }
  const matches = [];
  const word = char => !!char && /[\p{L}\p{N}\p{M}_]/u.test(char);
  for (const section of segments) {
    const chars = [], offsets = [];
    let space = false;
    for (let index = 0; index < section.raw.length; index++) {
      const char = section.raw[index];
      if (/\s/u.test(char)) {
        if (chars.length && !space) { chars.push(' '); offsets.push(index); }
        space = true;
      } else { chars.push(char); offsets.push(index); space = false; }
    }
    const text = chars.join('');
    let index = text.indexOf(quote);
    while (index >= 0) {
      if ((word(quote[0]) && word(text[index - 1])) || (word(quote[quote.length - 1]) && word(text[index + quote.length]))) {
        index = text.indexOf(quote, index + 1); continue;
      }
      const start = offsets[index], end = offsets[index + quote.length - 1] + 1;
      const first = section.parts.find(part => part.start <= start && part.end > start);
      const last = section.parts.find(part => part.start < end && part.end >= end);
      if (first && last) {
        const range = document.createRange();
        range.setStart(first.node, start - first.start); range.setEnd(last.node, end - last.start);
        if (normalize(range.toString()) === quote && [...range.getClientRects()].some(rect => rect.width > 0 && rect.height > 0)) matches.push(range);
      }
      if (matches.length > 1) return { status: 'ambiguous' };
      index = text.indexOf(quote, index + 1);
    }
  }
  if (matches.length !== 1) return { status: 'missing' };
  const range = matches[0], name = 'oneminute-research-source';
  let style, observer, selection;
  const clear = () => {
    observer?.disconnect();
    if (style) { CSS.highlights.delete(name); style.remove(); }
    if (selection?.rangeCount && selection.getRangeAt(0) === range) selection.removeAllRanges();
    if (window[stateKey]?.id === request.id) delete window[stateKey];
  };
  if (globalThis.CSS?.highlights && globalThis.Highlight) {
    style = document.createElement('style');
    style.textContent = `::highlight(${name}) { background-color: Highlight; color: HighlightText; }`;
    document.head.append(style);
    CSS.highlights.set(name, new Highlight(range));
    // If CSP blocks inline highlight styling, use the engine's selection paint.
    if (!style.sheet) { CSS.highlights.delete(name); style.remove(); style = undefined; }
  }
  if (!style) {
    selection = window.getSelection();
    if (!selection) return { status: 'unsupported' };
    selection.removeAllRanges(); selection.addRange(range);
    if (normalize(selection.toString()) !== quote) { selection.removeAllRanges(); return { status: 'unsupported' }; }
  }
  range.startContainer.parentElement.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  const rect = range.getBoundingClientRect();
  if (rect.top < 0 || rect.bottom > innerHeight) window.scrollBy({ top: rect.top - innerHeight / 2, behavior: 'instant' });
  // A live Range must not continue painting different text after a site update.
  observer = new MutationObserver(() => {
    if (!range.startContainer.isConnected || !range.endContainer.isConnected || normalize(range.toString()) !== quote || !visible(range.startContainer.parentElement)) clear();
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
  window[stateKey] = { id: request.id, clear };
  return { status: 'matched' };
})
