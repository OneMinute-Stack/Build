import { invoke, isTauri } from "@tauri-apps/api/core";
import { MAX_RECORDING_BYTES, prepareVoiceUpload } from "./pcm";
import { preserveVoiceFailure } from "./credentials";

// Audio is decoded/resampled on the device; Rust authenticates the upload to the Worker.
export async function transcribeRecording(audio: Blob, requestId: string, signal: AbortSignal): Promise<string | null> {
  try {
    signal.throwIfAborted();
    if (!isTauri() || !audio.size || audio.size > MAX_RECORDING_BYTES) throw new Error();
    const bytes = await prepareVoiceUpload(audio, signal);
    signal.throwIfAborted();
    const text = await invoke<string | null>("voice_transcribe", bytes, {
      headers: { "x-voice-request-id": requestId, "x-voice-mime": "audio/wav" },
    });
    signal.throwIfAborted();
    if (text === null) return null;
    if (typeof text !== "string") throw new Error();
    if (!text.trim()) return null;
    return text;
  } catch (error) { throw preserveVoiceFailure(error); }
}
