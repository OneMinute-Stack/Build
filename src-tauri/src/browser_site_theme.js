(light => {
  if (window.top !== window || location.protocol !== "https:") return;
  const github = location.hostname === "github.com";
  if (!github && !["youtube.com", "www.youtube.com", "m.youtube.com"].includes(location.hostname)) return;

  // Use the site's own palettes without writing cookies or account preferences.
  const root = document.documentElement;
  const apply = () => {
    if (github) {
      const mode = light ? "light" : "dark";
      if (root.getAttribute("data-color-mode") !== mode) root.setAttribute("data-color-mode", mode);
    } else {
      root.toggleAttribute("dark", !light);
      root.toggleAttribute("light", light);
      document.querySelector("ytd-masthead")?.toggleAttribute("dark", !light);
    }
  };
  // Client-side navigations can restore the site's theme without a new page load.
  const key = Symbol.for("oneminute.siteTheme");
  window[key]?.disconnect();
  apply();
  const observer = new MutationObserver(apply);
  observer.observe(root, { attributeFilter: github ? ["data-color-mode"] : ["dark", "light"] });
  window[key] = observer;
})
