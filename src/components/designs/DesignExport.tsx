import { useState, type RefObject } from 'react';
import { CheckCircle2, Download, LoaderCircle } from 'lucide-react';
import { useDesignExport, type DesignExportFormat } from '../../hooks/useDesignExport';
import type { DesignDocument, DesignNode } from '../../services/designs/model';
import './DesignExport.css';

export default function DesignExport({ document, node, canvas, zoom }: { document: DesignDocument; node: DesignNode; canvas: RefObject<HTMLDivElement | null>; zoom: number }) {
  const [format, setFormat] = useState<DesignExportFormat>('png'), [scale, setScale] = useState(2);
  const { busy, message, error, download } = useDesignExport();
  return <section className="design-export" aria-label="Export artwork">
    <h3>Export</h3>
    <div className="design-export-options">
      <select aria-label="Export scale" disabled={busy || format !== 'png'} value={format === 'png' ? scale : 1} onChange={event => setScale(Number(event.target.value))}>{[1, 2, 3, 4].map(value => <option key={value} value={value}>{value}×</option>)}</select>
      <select aria-label="Export format" disabled={busy} value={format} onChange={event => setFormat(event.target.value as DesignExportFormat)}>{(['png', 'svg', 'pdf'] as const).map(value => <option key={value} value={value}>{value.toUpperCase()}</option>)}</select>
    </div>
    <button className="design-export-download" disabled={busy || node.hidden} onClick={() => void download(document, node.id, node.name, canvas.current, zoom, format, scale)}>{busy ? <LoaderCircle className="design-export-spinner" /> : <Download />}<span>{busy ? 'Exporting…' : `Export ${node.name}`}</span></button>
    {error && <p className="design-export-error" role="alert">{error}</p>}
    {message && <div className="design-export-toast" role="status" aria-live="polite"><CheckCircle2 /><span>{message}</span></div>}
  </section>;
}
