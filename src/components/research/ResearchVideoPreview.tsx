import { useState } from 'react';
import { Play } from 'lucide-react';
import { youtubeVideo } from '../../services/researchAI/video';

export default function ResearchVideoPreview({ url, onOpen }: { url: string; onOpen: (url: string) => void }) {
  const [failed, setFailed] = useState(false);
  const video = youtubeVideo(url);
  if (!video) return <span>Video preview unavailable</span>;
  return <a className="research-video-preview" href={video.url} aria-label="Open source video in Build browser"
    onClick={event => { event.preventDefault(); onOpen(video.url); }}>
    {!failed && <img src={video.thumbnail} alt="YouTube video thumbnail" draggable={false} onError={() => setFailed(true)} />}
    <span className="research-video-play"><Play aria-hidden="true" /><span>Watch source video</span></span>
  </a>;
}
