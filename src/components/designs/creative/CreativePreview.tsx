import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { CodeComponent } from '../../../services/designs/creative/model';
import { creativeSandboxDocument } from '../../../services/designs/creative/sandbox';
import { useCreativeVisibility } from '../../../hooks/useCreativeVisibility';
export const CreativePreviewEnabled = createContext(true);
let runtime: Promise<string> | undefined;
function loadRuntime() { return runtime ??= import('../../../services/designs/creative/generated/runtime.js?raw').then(module => module.default).catch(error=>{runtime=undefined;throw error;}); }
export default function CreativePreview({ code, background, mode, interactive = false, onExit }: { code: CodeComponent; background: string; mode: 'light' | 'dark'; interactive?: boolean; onExit?: () => void }) {
  const enabled = useContext(CreativePreviewEnabled);
  const { ref, active, reduced } = useCreativeVisibility(enabled);
  const frame = useRef<HTMLIFrameElement>(null), [script, setScript] = useState(''), [status, setStatus] = useState('loading');
  const nonce = useMemo(() => crypto.randomUUID(), []);
  const srcDoc = useMemo(() => script ? creativeSandboxDocument(script,nonce) : undefined,[script,nonce]);
  const codeKey = JSON.stringify(code);
  const exit = useRef(onExit); exit.current = onExit;
  const input = useRef({code,background,mode,reduced,interactive});input.current={code,background,mode,reduced,interactive};
  useEffect(() => { if (!active || script) return; let cancelled=false;loadRuntime().then(value=>{if(!cancelled)setScript(value);}).catch(()=>{if(!cancelled)setStatus('error');});return()=>{cancelled=true;}; },[active,script]);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      if (event.data?.type === 'build-creative-ready') frame.current.contentWindow?.postMessage({type:'build-creative-update',input:input.current},'*');
      if (event.data?.type === 'build-creative-status' && ['ready','error'].includes(event.data.status)) setStatus(event.data.status);
      if (event.data?.type === 'build-creative-escape') { if(exit.current) exit.current(); else frame.current.closest('dialog')?.dispatchEvent(new Event('cancel',{cancelable:true})); }
    };
    window.addEventListener('message',receive);return()=>window.removeEventListener('message',receive);
  },[]);
  useEffect(() => {
    if (!active) return;
    setStatus('loading');
    frame.current?.contentWindow?.postMessage({type:'build-creative-update',input:input.current},'*');
    const timeout = window.setTimeout(() => setStatus(current => current === 'ready' ? current : 'error'), 8000);
    return () => window.clearTimeout(timeout);
  },[active,srcDoc,codeKey,background,mode,reduced,interactive]);
  return <div ref={ref} data-creative={code.id} data-creative-status={status} data-creative-active={active} data-creative-reduced={reduced} style={{position:'absolute',inset:0,overflow:'hidden',borderRadius:'inherit',background,pointerEvents:interactive?'auto':'none'}}>
    {active && srcDoc && <iframe ref={frame} title={`${code.id} live preview`} sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={srcDoc} onLoad={()=>frame.current?.contentWindow?.postMessage({type:"build-creative-update",input:input.current},"*")} tabIndex={interactive?0:-1} style={{display:'block',border:0,width:'100%',height:'100%',visibility:status==='ready'?'visible':'hidden',pointerEvents:interactive?'auto':'none'}} />}
    {status !== 'ready' && active && <span style={{position:'absolute',inset:0,display:'grid',placeItems:'center',fontSize:12,color:'var(--text-secondary)'}}>{status === 'error' ? 'Preview unavailable' : 'Loading preview…'}</span>}
  </div>;
}
