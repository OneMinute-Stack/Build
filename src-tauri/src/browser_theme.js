(light => {
  // Evaluated by Rust while the native surface is hidden. The result is read
  // through the native evaluation callback, never website-accessible IDE IPC.
  if (window.top !== window || !['google.com', 'www.google.com'].includes(location.hostname) || !['/', '/search'].includes(location.pathname)) return { ready: false };
  try {
    const matches = element => {
      const channels = getComputedStyle(element).backgroundColor.match(/[\d.]+/g)?.map(Number);
      return channels && (channels.length < 4 || channels[3] > 0.9) && channels.slice(0, 3).every(value => light ? value >= 150 : value < 150);
    };
    const scheme = light ? "1" : "2";
    const key = "oms.google-theme-attempted";
    if (matches(document.body) || matches(document.documentElement)) {
      sessionStorage.removeItem(key);
      return { ready: true };
    }
    if (sessionStorage.getItem(key) === scheme) return { ready: false };
    const link = [...document.querySelectorAll('a[href]')].find(anchor => {
      const url = new URL(anchor.href, location.href);
      return url.origin === location.origin && url.pathname === '/setprefs' && url.searchParams.get('cs') === scheme;
    });
    if (!link) return { ready: false };
    // A failed preference change must never cause a navigation loop.
    sessionStorage.setItem(key, scheme);
    return { redirect: link.href };
  } catch { return { ready: false }; }
})
