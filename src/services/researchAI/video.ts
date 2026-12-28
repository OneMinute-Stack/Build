// Keep video previews restricted to public YouTube URLs; never render arbitrary HTML.
export function youtubeVideo(url: string): { id: string; url: string; thumbnail: string } | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
    const host = parsed.hostname, parts = parsed.pathname.split('/').filter(Boolean);
    const id = host === 'youtu.be' && parts.length === 1 ? parts[0]
      : ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host)
        ? parsed.pathname === '/watch' ? parsed.searchParams.get('v')
          : parts.length === 2 && ['embed', 'shorts', 'live'].includes(parts[0]) ? parts[1] : null
        : null;
    if (!id || !/^[\w-]{11}$/.test(id)) return null;
    const time = parsed.searchParams.get('t') ?? parsed.searchParams.get('start');
    return { id, url: `https://www.youtube.com/watch?v=${id}${time && /^\d+s?$/.test(time) ? `&t=${parseInt(time, 10)}` : ''}`,
      thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
  } catch { return null; }
}
