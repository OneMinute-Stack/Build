import { VoiceActivity } from "./vad.ts";
import { MAX_RECORDING_BYTES, SAMPLE_RATE } from "./pcm";
import { PlainRecorder } from "./plainRecorder";

export const VOICE_ERROR = "Voice transcription unavailable now";

export function recordingMimeType() {
  return ["audio/webm;codecs=opus", "audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/ogg;codecs=opus"]
    .find(type => MediaRecorder.isTypeSupported(type));
}

/** Captures audio only in memory. Cancelling never produces an upload. */
export async function startRecording(signal: AbortSignal, onFailure: () => void) {
  const plain = /Linux/.test(navigator.platform);
  let mimeType: string | undefined;
  let stream: MediaStream;
  try {
    signal.throwIfAborted();
    mimeType = plain ? undefined : recordingMimeType();
    if (!plain && !mimeType) throw new Error();
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch { throw new Error(VOICE_ERROR); }
  let context: AudioContext | undefined;
  let recorder: MediaRecorder | PlainRecorder | undefined;
  let chunks: Blob[] = [];
  let bytes = 0;
  let ended = false;
  let resolveStop: ((blob: Blob | null) => void) | undefined;
  let rejectStop: (() => void) | undefined;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  let vadTimer: ReturnType<typeof setInterval> | undefined;
  const activity = new VoiceActivity();
  const releaseMicrophone = () => {
    clearInterval(vadTimer);
    stream.getTracks().forEach(track => track.stop());
  };
  const release = () => {
    releaseMicrophone();
    void context?.close().catch(() => {});
  };
  const cancel = () => {
    clearTimeout(stopTimer);
    ended = true;
    signal.removeEventListener("abort", cancel);
    try {
      if (recorder instanceof PlainRecorder) recorder.cancel();
      else if (recorder?.state === "recording") recorder.stop();
    } catch { /* Always release the microphone. */ }
    release();
    chunks = [];
    rejectStop?.();
  };
  try {
    signal.throwIfAborted();
    context = new AudioContext(plain ? { sampleRate: SAMPLE_RATE } : undefined);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;
    const source = context.createMediaStreamSource(stream);
    source.connect(analyser);
    await context.resume();
    signal.throwIfAborted();
    const samples = new Float32Array(analyser.fftSize);
    const spectrum = new Float32Array(analyser.frequencyBinCount);
    let lastSample = performance.now();
    const sampleActivity = () => {
      if (activity.shouldTranscribe) return;
      const now = performance.now();
      try {
        analyser.getFloatTimeDomainData(samples);
        analyser.getFloatFrequencyData(spectrum);
        activity.observe(samples, spectrum, context!.sampleRate, now - lastSample);
      } catch { activity.allowUncertain(); }
      lastSample = now;
      if (activity.shouldTranscribe) clearInterval(vadTimer);
    };
    recorder = plain ? await PlainRecorder.open(context, source) : new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64_000 });
    signal.throwIfAborted();
    recorder.ondataavailable = (event: { data: Blob }) => {
      if (ended || !event.data.size) return;
      bytes += event.data.size;
      if (bytes > MAX_RECORDING_BYTES) { cancel(); onFailure(); return; }
      chunks.push(event.data);
    };
    recorder.onerror = () => { if (!ended) { cancel(); onFailure(); } };
    recorder.onstop = () => {
      clearTimeout(stopTimer);
      signal.removeEventListener("abort", cancel);
      release();
      if (!ended) {
        ended = true;
        if (resolveStop) resolveStop(activity.shouldTranscribe ? new Blob(chunks, { type: recorder!.mimeType }) : null);
        else onFailure();
      }
      chunks = [];
    };
    stream.getAudioTracks().forEach(track => track.addEventListener("ended", () => {
      if (!ended && recorder?.state === "recording") { cancel(); onFailure(); }
    }, { once: true }));
    signal.addEventListener("abort", cancel, { once: true });
    recorder.start(1000);
    vadTimer = setInterval(sampleActivity, 30);
    return {
      analyser,
      cancel,
      stop: () => new Promise<Blob | null>((resolve, reject) => {
        if (ended || recorder?.state !== "recording" || resolveStop) { reject(new Error(VOICE_ERROR)); return; }
        resolveStop = resolve;
        rejectStop = () => reject(new Error(VOICE_ERROR));
        stopTimer = setTimeout(() => { cancel(); onFailure(); }, 5000);
        sampleActivity();
        recorder.stop();
        // Keep the worklet running until it delivers the final samples.
        releaseMicrophone();
      }),
    };
  } catch {
    cancel();
    throw new Error(VOICE_ERROR);
  }
}

export function appendDictation(draft: string, text: string) {
  const transcript = text.trim();
  return transcript ? draft + (draft && !/\s$/.test(draft) ? " " : "") + transcript : draft;
}
