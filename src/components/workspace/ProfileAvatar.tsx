import { useState } from "react";
import fallbackAvatar from "../../assets/profile-avatar.svg";

export default function ProfileAvatar({ src }: { src?: string | null }) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const source = src && src !== failedSource ? src : fallbackAvatar;
  return <img className="activity-profile-avatar" src={source} alt="" width={20} height={20} draggable={false} referrerPolicy="no-referrer" onError={() => { if (src && source !== fallbackAvatar) setFailedSource(src); }} />;
}
