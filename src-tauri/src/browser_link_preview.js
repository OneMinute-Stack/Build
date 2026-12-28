(() => {
  if (window !== window.top || !["http:", "https:"].includes(location.protocol)) return;

  // The native website surface sits above the IDE. Keep the preview local to
  // its document, with no bridge, navigation, or requests to the destination.
  const host = document.createElement("span");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `
    all: initial !important; position: fixed !important; bottom: 0 !important;
    z-index: 2147483647 !important; pointer-events: none !important;
    direction: ltr !important; user-select: none !important;
  `;
  const badge = document.createElement("span");
  host.attachShadow({ mode: "closed" }).append(badge);
  // Use system UI colors and type inside the isolated website webview.
  badge.style.cssText = `
    display: block; box-sizing: border-box; max-width: 65vw;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    color-scheme: light dark; color: CanvasText; background: Canvas;
    background: color-mix(in srgb, Canvas 94%, CanvasText);
    border: 1px solid color-mix(in srgb, Canvas 78%, CanvasText);
    border-bottom: 0; font: small/1.4 system-ui, sans-serif;
    padding: .2em .6em; box-shadow: 0 0 .4em #0002;
  `;

  let link, right, width, height;
  function position(event) {
    const moveRight = event.clientY >= innerHeight - height && event.clientX <= Math.min(width, innerWidth / 2);
    if (right === moveRight) return;
    right = moveRight;
    host.style.setProperty("left", right ? "auto" : "0", "important");
    host.style.setProperty("right", right ? "0" : "auto", "important");
    badge.style.borderRadius = right ? ".4em 0 0" : "0 .4em 0 0";
  }
  function hide() {
    if (!link) return;
    link = undefined;
    observer.disconnect();
    window.removeEventListener("pointermove", position, true);
    host.remove();
  }
  function show() {
    if (!link?.isConnected || !link.hasAttribute("href")) return hide();
    let url;
    try { url = new URL(link.getAttribute("href"), link.baseURI); }
    catch { return hide(); }
    url.username = url.password = "";
    badge.textContent = ["javascript:", "data:"].includes(url.protocol) ? url.protocol : url.href;
    if (!host.isConnected) document.documentElement.append(host);
    width = host.offsetWidth;
    height = host.offsetHeight;
  }
  const observer = new MutationObserver(show);
  window.addEventListener("pointerover", event => {
    if (!event.isTrusted || event.pointerType === "touch") return;
    const next = event.composedPath().find(node => node.matches?.("a[href], area[href]"));
    if (next === link) return;
    hide();
    if (!next) return;
    link = next;
    observer.observe(link, { attributeFilter: ["href"] });
    show();
    if (!link) return;
    position(event);
    window.addEventListener("pointermove", position, true);
  }, true);
  window.addEventListener("pointerout", event => { if (!event.relatedTarget) hide(); }, true);
  for (const event of ["blur", "pagehide", "pointercancel", "click", "resize", "popstate", "hashchange"]) {
    window.addEventListener(event, hide, event === "click");
  }
  document.addEventListener("visibilitychange", hide);
})();
