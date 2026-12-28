import type { ReactNode } from 'react';
import './DesignDeviceFrame.css';

/** Device chrome is separate from editable screen layers and never intercepts canvas input. */
export default function DesignDeviceFrame({ children, background, mode }: { children: ReactNode; background?: string; mode: 'light' | 'dark' }) {
  return <>
    <div className="design-device-hardware" aria-hidden="true"><i className="design-device-mute" /><i className="design-device-volume-up" /><i className="design-device-volume-down" /><i className="design-device-power" /></div>
    <div className="design-device-screen" style={{ background }}>
      {children}
      <div className="design-device-status" data-mode={mode} aria-hidden="true">
        <span className="design-device-time">9:41</span>
        <span className="design-device-island"><i /></span>
        <svg className="design-device-indicators" viewBox="0 0 70 16" fill="currentColor">
          <rect x="0" y="10" width="3" height="4" rx=".6" /><rect x="5" y="7" width="3" height="7" rx=".6" /><rect x="10" y="4" width="3" height="10" rx=".6" /><rect x="15" y="1" width="3" height="13" rx=".6" />
          <path d="M25 5a12 12 0 0 1 16 0l-2 2a9 9 0 0 0-12 0zM29 9a6 6 0 0 1 8 0l-2 2a3 3 0 0 0-4 0zM31 13a2 2 0 0 1 4 0l-2 2z" />
          <rect x="47" y="2" width="19" height="12" rx="3" fill="none" stroke="currentColor" opacity=".5" /><rect x="49" y="4" width="15" height="8" rx="1.5" /><rect x="67" y="6" width="2" height="4" rx="1" opacity=".5" />
        </svg>
      </div>
      <div className="design-device-home" data-mode={mode} aria-hidden="true" />
    </div>
  </>;
}
