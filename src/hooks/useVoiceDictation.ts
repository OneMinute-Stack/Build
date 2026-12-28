import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_RECORDING_SECONDS } from "../services/voice/pcm";
import { startRecording, VOICE_ERROR } from "../services/voice/recording";
import { transcribeRecording } from "../services/voice/transcription";
import { NO_SPEECH } from "../services/voice/vad";
import { prepareVoice, voiceFailure } from "../services/voice/credentials";

type Phase = "idle" | "preparing" | "recording" | "transcribing";
type Session = { abort: AbortController; recording?: Awaited<ReturnType<typeof startRecording>>; stopping?: boolean };
export function useVoiceDictation(owner: string, visible: boolean, onTranscript: (text: string) => void) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState("");
  const [recoverable, setRecoverable] = useState(false);
  const [persistent, setPersistent] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const active = useRef<Session | null>(null);
  const callback = useRef(onTranscript);
  callback.current = onTranscript;
  const cancel = useCallback(() => {
    const session = active.current;
    active.current = null;
    session?.abort.abort();
    session?.recording?.cancel();
    setAnalyser(null); setPhase("idle"); setSeconds(0);
  }, []);
  useEffect(() => { cancel(); setError(""); setRecoverable(false); setPersistent(false); return cancel; }, [owner, visible, cancel]);
  useEffect(() => {
    if (phase !== "recording") return;
    const started = performance.now();
    const timer = window.setInterval(() => {
      const elapsed = Math.floor((performance.now() - started) / 1000);
      if (elapsed >= MAX_RECORDING_SECONDS) { cancel(); setError(VOICE_ERROR); }
      else setSeconds(elapsed);
    }, 250);
    return () => window.clearInterval(timer);
  }, [phase, cancel]);
  async function start() {
    if (active.current || !visible) return;
    setError(""); setRecoverable(false); setPersistent(false); setSeconds(0); setPhase("preparing");
    const session: Session = { abort: new AbortController() };
    active.current = session;
    const fail = () => { if (active.current === session) { cancel(); setError(VOICE_ERROR); } };
    try {
      await prepareVoice();
      if (active.current !== session) return;
      session.recording = await startRecording(session.abort.signal, fail);
      if (active.current !== session) { session.recording.cancel(); return; }
      setAnalyser(session.recording.analyser); setPhase("recording");
    } catch (error) { if (active.current === session) { cancel(); showFailure(error); } }
  }
  async function stop() {
    const session = active.current;
    if (!session?.recording || session.stopping) return;
    session.stopping = true;
    setAnalyser(null); setPhase("transcribing");
    try {
      const audio = await session.recording.stop();
      if (active.current !== session) return;
      if (!audio) { cancel(); setError(NO_SPEECH); return; }
      const text = await transcribeRecording(audio, crypto.randomUUID(), session.abort.signal);
      if (active.current !== session) return;
      if (text === null) { cancel(); setError(NO_SPEECH); return; }
      callback.current(text);
      cancel();
    } catch (error) { if (active.current === session) { cancel(); showFailure(error); } }
  }
  function showFailure(error: unknown) {
    const failure = voiceFailure(error);
    setError(failure.message); setRecoverable(failure.recoverable); setPersistent(failure.persistent);
  }
  async function authorize() {
    if (active.current || !visible) return;
    const session: Session = { abort: new AbortController() };
    active.current = session;
    setPhase("preparing");
    try {
      await prepareVoice(true);
      if (active.current !== session) return;
      cancel(); setError(""); setRecoverable(false); setPersistent(false);
    } catch (error) { if (active.current === session) { cancel(); showFailure(error); } }
  }
  return { phase, error, recoverable, persistent, authorize, seconds, analyser, start, stop, cancel, dismiss: () => setError("") };
}
