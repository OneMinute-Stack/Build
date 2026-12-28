import { useEffect, useRef } from "react";
import { LoaderCircle, Mic, X } from "lucide-react";
import type { useVoiceDictation } from "../../hooks/useVoiceDictation";

function Waveform({ analyser }: { analyser: AnalyserNode | null }) {
  const path = useRef<SVGPathElement>(null);
  const bars = useRef<SVGGElement>(null);
  useEffect(() => {
    if (!analyser) return;
    const samples = new Float32Array(analyser.fftSize);
    const history = new Float32Array(37);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0, lastDraw = 0, lastBar = performance.now(), peak = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - lastDraw < 1000 / 30) return;
      lastDraw = now;
      analyser.getFloatTimeDomainData(samples);
      let energy = 0;
      for (const sample of samples) energy += sample * sample;
      // Keep quiet sections as dots and make normal speech readable without fake motion.
      peak = Math.max(peak, Math.min(1, Math.sqrt(Math.max(0, Math.sqrt(energy / samples.length) - .008)) * 2.5));
      if (now - lastBar >= 100) {
        history.copyWithin(0, 1);
        history[history.length - 1] = peak;
        peak = 0;
        lastBar = now;
        path.current?.setAttribute("d", Array.from(history, (level, i) => {
          const height = Math.max(.1, level * 24);
          return `M${i * 4 + 2},${14 - height / 2}v${height}`;
        }).join(" "));
      }
      bars.current?.setAttribute("transform", `translate(${reducedMotion ? 0 : -(now - lastBar) / 100 * 4},0)`);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [analyser]);
  return <svg className="voice-waveform" viewBox="0 0 144 28" aria-hidden="true"><g ref={bars}><path ref={path} d={Array.from({ length: 37 }, (_, i) => `M${i * 4 + 2},14v.1`).join(" ")} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></g></svg>;
}

export default function VoiceDictation({ voice, disabled }: { disabled: boolean; voice: ReturnType<typeof useVoiceDictation> }) {
  if (voice.phase === "idle") return <button type="button" disabled={disabled} aria-label="Dictate message" title="Dictate message" onClick={() => void voice.start()}><Mic /></button>;
  return <div className="voice-dictation" role="group" aria-label="Voice dictation">
    {voice.phase === "recording" ? <>
      <Waveform analyser={voice.analyser} />
      <span className="voice-time" aria-label="Recording time">{Math.floor(voice.seconds / 60)}:{String(voice.seconds % 60).padStart(2, "0")}</span>
      <button type="button" aria-label="Cancel recording" title="Cancel recording" onClick={voice.cancel}><X /></button>
      <button className="voice-recording-stop" type="button" aria-label="Stop recording" title="Stop recording" onClick={() => void voice.stop()}><span aria-hidden="true" /></button>
    </> : <>
      <LoaderCircle className="agent-spinner" />
      <span role="status">{voice.phase === "preparing" ? "Starting…" : "Transcribing…"}</span>
      {voice.phase === "preparing" && <button type="button" aria-label="Cancel recording" onClick={voice.cancel}><X /></button>}
    </>}
  </div>;
}
