import { repository } from "../../site";

// The repo-wide latest release can belong to another OS. Only redirect to the
// expected GitHub asset, even if a manifest contains a malformed URL.
const files = new Map([
  ["OneMinute-Build-windows-x86_64.exe", "windows-x86_64-nsis"],
  ["OneMinute-Build-linux-x86_64.AppImage", "linux-x86_64-appimage"],
  ["OneMinute-Build-linux-x86_64.deb", "linux-x86_64-deb"],
]);

export async function GET(_request: Request, { params }: { params: Promise<{ filename: string }> }) {
  const { filename } = await params;
  const key = files.get(filename);
  if (!key) return new Response("Unknown installer", { status: 404 });
  const [os, arch] = key.split("-");
  const feed = `https://raw.githubusercontent.com/OneMinute-Stack/Build/updates-${os}/latest-${os}-${arch}.json`;
  try {
    const result = await fetch(feed, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (result.ok) {
      const { version, platforms } = await result.json();
      const url = `${repository}/releases/download/${os}-v${version}/${filename}`;
      if (typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version) && platforms?.[key]?.url === url) {
        return Response.redirect(url, 307);
      }
    }
  } catch {
    // The private repository or its public feed may not be accessible yet.
  }
  return Response.redirect(`${repository}/releases`, 307);
}
