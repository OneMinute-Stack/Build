import { YoutubeTranscript, YoutubeTranscriptNotAvailableLanguageError } from 'youtube-transcript';

// The upstream extractor reports srv3 offsets in milliseconds and classic XML
// offsets in seconds. Determine the format from the response, never its magnitude.
export async function extractTranscript(videoId, language = 'en', fetchImpl = fetch) {
  if (!/^[\w-]{11}$/.test(videoId) || !/^[a-zA-Z0-9-]{1,35}$/.test(language)) throw new Error('Invalid video ID or language.');
  let milliseconds = false, title = '', generated = null, selectedLanguage = language;
  const guardedFetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.protocol !== 'https:' || !['www.youtube.com', 'youtube.com'].includes(url.hostname) || url.port || url.username || url.password) throw new Error('Unsupported transcript URL.');
    const response = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`YouTube returned HTTP ${response.status}.`);
    const reader = response.body?.getReader();
    if (!reader) throw new Error('YouTube returned an empty response.');
    const parts = []; let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read(); if (done) break;
        size += value.byteLength;
        if (size > 8_000_000) throw new Error('YouTube response is too large.');
        parts.push(value);
      }
    } finally { await reader.cancel(); }
    const body = Buffer.concat(parts).toString('utf8');
    if (url.pathname === '/api/timedtext') milliseconds = /<p\s+t="\d+"\s+d="\d+"/.test(body);
    if (url.pathname.includes('/youtubei/v1/player')) {
      try {
        const player = JSON.parse(body);
        title = typeof player.videoDetails?.title === 'string' ? player.videoDetails.title : '';
        const tracks = player.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
        const track = tracks.find(t => t.languageCode === selectedLanguage) ?? tracks[0];
        generated = track ? track.kind === 'asr' : null;
      } catch { /* The extractor reports unusable player responses. */ }
    }
    return new Response(body, { status: response.status, headers: response.headers });
  };
  let rows;
  try { rows = await YoutubeTranscript.fetchTranscript(videoId, { lang: language, fetch: guardedFetch }); }
  catch (error) {
    if (!(error instanceof YoutubeTranscriptNotAvailableLanguageError)) throw error;
    selectedLanguage = '';
    rows = await YoutubeTranscript.fetchTranscript(videoId, { fetch: guardedFetch });
  }
  if (!rows.length) throw new Error('YouTube returned no caption text. Captions may be unavailable or requests may be blocked.');
  const scale = milliseconds ? 1000 : 1;
  const segments = rows.map(row => ({ text: row.text, start: row.offset / scale, duration: row.duration / scale }));
  if (segments.some(s => !s.text?.trim() || !Number.isFinite(s.start) || !Number.isFinite(s.duration) || s.start < 0 || s.duration < 0)) throw new Error('YouTube returned invalid caption segments.');
  return { version: 1, videoId, title: title.slice(0, 300) || `YouTube video ${videoId}`, language: rows[0].lang || language, generated, segments };
}
