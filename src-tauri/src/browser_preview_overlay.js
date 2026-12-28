// The native child sits above the shell. Keep its decoration outside the
// project's body and out of hit testing, accessibility and snapshot results.
(() => {
  const state = window.__buildPreview;
  if (self !== top || !state || state.stopped || state.overlay) return;
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;overflow:hidden!important;pointer-events:none!important;user-select:none!important;';
  const root = host.attachShadow({ mode: 'closed' });
  const frame = document.createElement('div');
  frame.style.cssText = 'position:absolute;inset:0;box-shadow:inset 0 0 10px #429aff99,inset 0 0 26px #2588ff50;';
  const cursor = document.createElement('div');
  cursor.style.cssText = 'position:absolute;left:0;top:0;width:24px;height:24px;transform:translate(60vw,55vh);';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.style.cssText = 'display:block;transform-origin:3px 3px;filter:drop-shadow(0 1px 1px #001a4950) drop-shadow(0 3px 5px #1356c843);';
  const gradient = document.createElementNS(svg.namespaceURI, 'linearGradient');
  gradient.id = 'pointer';
  gradient.setAttribute('x2', '35%');
  gradient.setAttribute('y2', '100%');
  for (const [offset, color] of [['0', '#65bcff'], ['1', '#2563ff']]) {
    const stop = document.createElementNS(svg.namespaceURI, 'stop');
    stop.setAttribute('offset', offset);
    stop.setAttribute('stop-color', color);
    gradient.append(stop);
  }
  const arrow = document.createElementNS(svg.namespaceURI, 'path');
  arrow.setAttribute('d', 'M2.1 3.9C1.7 2.5 3.1 1.5 4.3 2.1L21 10.2C22.4 10.9 22.1 12.9 20.6 13.2L14 14.4Q13.1 14.6 12.7 15.4L9.7 21.2C9 22.5 7 22.3 6.6 20.8Z');
  arrow.setAttribute('stroke-width', '1.5');
  arrow.setAttribute('stroke', 'white');
  arrow.setAttribute('fill', 'url(#pointer) #3385ff');
  svg.append(gradient, arrow);
  const ring = document.createElement('div');
  ring.style.cssText = 'position:absolute;left:-11px;top:-11px;width:28px;height:28px;box-shadow:inset 0 0 0 1.5px #429affaa;background:#429aff33;border-radius:50%;opacity:0;';
  cursor.append(ring, svg);
  root.append(frame, cursor);
  const mount = () => { if (!host.isConnected && !state.stopped) document.documentElement.append(host); };
  mount();

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let arriving = 0;
  state.overlay = {
    remove: () => host.remove(),
    point(x, y) {
      mount();
      const now = performance.now();
      cursor.style.transition = reduced.matches ? 'none' : 'transform 180ms cubic-bezier(.2,.72,.25,1)';
      cursor.style.transform = 'translate3d(' + (x - 3) + 'px,' + (y - 3) + 'px,0)';
      // The dispatcher polls pending actions and rechecks the hit target
      // before sending any input. Never wait for a background animation frame.
      if (!arriving && !reduced.matches) arriving = now + 180;
      if (now < arriving) return true;
      arriving = 0;
      if (!reduced.matches) {
        svg.animate([{ transform: 'scale(1)' }, { transform: 'scale(.85)' }, { transform: 'scale(1)' }], 210);
        ring.animate([{ opacity: 1, transform: 'scale(.25)' }, { opacity: 0, transform: 'scale(1.4)' }], 430);
      }
      return false;
    },
    capture(hide) {
      host.style.setProperty('visibility', hide ? 'hidden' : 'visible', 'important');
      return { hidden: hide };
    },
  };
})();
