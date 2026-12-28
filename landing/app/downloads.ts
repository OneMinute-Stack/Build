type Browser = Pick<Navigator, "userAgent" | "platform" | "maxTouchPoints"> & {
  userAgentData?: { platform?: string; mobile?: boolean };
};

export function desktopOS({ userAgentData, platform, userAgent, maxTouchPoints }: Browser) {
  // Android reports Linux, and iPadOS can request the desktop Mac user agent.
  const os = userAgentData?.platform || platform;
  if (userAgentData?.mobile || /Android|CrOS|Chrome OS|iPhone|iPod|iPad|Mobile/i.test(`${os} ${userAgent}`)) return null;
  if (/^Mac/i.test(os) && maxTouchPoints > 1) return null;
  if (/^Win/i.test(os) || /Windows NT/i.test(userAgent)) return "Windows";
  if (/^Mac/i.test(os) || /Macintosh/i.test(userAgent)) return "macOS";
  if (/^Linux/i.test(os) || /Linux/i.test(userAgent)) {
    if (/arm|aarch64|i[3-6]86/i.test(`${os} ${userAgent}`)) return null;
    return "Linux";
  }
  return null;
}

export const installers = [
  { os: "Windows", format: ".exe", href: "/download/OneMinute-Build-windows-x86_64.exe" },
  { os: "Linux", format: "AppImage", href: "/download/OneMinute-Build-linux-x86_64.AppImage" },
  { os: "Linux", format: ".deb", href: "/download/OneMinute-Build-linux-x86_64.deb" },
] as const;
