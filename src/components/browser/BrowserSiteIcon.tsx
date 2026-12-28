import { useState } from "react";
import BrowserIcon from "./BrowserIcon";

function faviconOrigin(url: string) {
  try {
    const site = new URL(url);
    const host = site.hostname.replace(/\.$/, "");
    if (site.protocol !== "https:" || /(?:^|\.)localhost$|^127\.\d+\.\d+\.\d+$|^0\.0\.0\.0$|^\[::1?\]$/.test(host)) return null;
    return site.origin;
  } catch {
    return null;
  }
}

export default function BrowserSiteIcon({ url }: { url: string }) {
  const [loadedOrigin, setLoadedOrigin] = useState("");
  const origin = faviconOrigin(url);
  // Keep the same icon slot for local pages, pending requests and failed loads.
  return (
    <span className="browser-site-icon" aria-hidden="true">
      {loadedOrigin !== origin && <BrowserIcon />}
      {origin && <img draggable={false} key={origin} src={origin + "/favicon.ico"} alt="" loading="lazy" decoding="async"
        referrerPolicy="no-referrer" onLoad={() => setLoadedOrigin(origin)} onError={() => setLoadedOrigin("")} />}
    </span>
  );
}
