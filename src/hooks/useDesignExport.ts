import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { selectionSvg } from '../services/designs/exportSvg';
import type { DesignDocument } from '../services/designs/model';
export type DesignExportFormat = 'png' | 'svg' | 'pdf';

export function useDesignExport() {
  const active = useRef<AbortController | null>(null);
  const dismiss = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  useEffect(() => () => { active.current?.abort(); if (dismiss.current) clearTimeout(dismiss.current); }, []);
  const download = async (design: DesignDocument, id: string, name: string, canvas: HTMLElement | null, zoom: number, format: DesignExportFormat, scale: number) => {
    if (active.current) return;
    if (!canvas) { setError('The canvas is not ready.'); return; }
    const controller = new AbortController(); active.current = controller;
    if (dismiss.current) clearTimeout(dismiss.current);
    setBusy(true); setMessage(''); setError('');
    try {
      const svg = await selectionSvg(design, id, canvas, zoom, controller.signal);
      controller.signal.throwIfAborted();
      const path = await invoke<string>('designs_export_artwork', { name, svg, format, scale: format === 'png' ? scale : 1 });
      if (!controller.signal.aborted) {
        setMessage(`${path.split(/[\\/]/).pop() || `${name}.${format}`} saved to Downloads`);
        dismiss.current = setTimeout(() => { setMessage(''); dismiss.current = null; }, 3000);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = error instanceof Error ? error.message : String(error);
        setError(message.includes('designs_export_artwork') && /not found|not allowed/i.test(message)
          ? 'Restart the updated desktop app to enable artwork exports.' : message);
      }
    } finally {
      if (!controller.signal.aborted) { setBusy(false); active.current = null; }
    }
  };
  return { busy, message, error, download };
}
