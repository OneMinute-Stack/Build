export const MAX_RECORDING_SECONDS = 300;
export const MAX_RECORDING_BYTES = 10 * 1024 * 1024;
export const SAMPLE_RATE = 16000;

/** Encode the decoded microphone samples as canonical mono PCM WAV. */
export function encodeVoiceWav(audio: AudioBuffer): ArrayBuffer {
  const length = audio.length;
  if (audio.sampleRate !== SAMPLE_RATE || !length || length > (MAX_RECORDING_SECONDS + 1) * SAMPLE_RATE ||
      audio.numberOfChannels < 1 || audio.numberOfChannels > 8 || 44 + length * 2 > MAX_RECORDING_BYTES)
    throw new Error("Invalid voice recording");
  const bytes = new ArrayBuffer(44 + length * 2);
  const view = new DataView(bytes);
  const tag = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  tag(0, "RIFF"); view.setUint32(4, bytes.byteLength - 8, true); tag(8, "WAVE");
  tag(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true); view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); tag(36, "data"); view.setUint32(40, length * 2, true);
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  for (let i = 0; i < length; i++) {
    let value = 0;
    for (const channel of channels) value += channel[i];
    value = Math.max(-1, Math.min(1, value / channels.length));
    view.setInt16(44 + i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
  }
  return bytes;
}

/** Existing webview codecs decode and resample locally; no upload or temporary file. */
export async function prepareVoiceUpload(recording: Blob, signal: AbortSignal): Promise<ArrayBuffer> {
  signal.throwIfAborted();
  if (!recording.size || recording.size > MAX_RECORDING_BYTES) throw new Error("Invalid voice recording");
  const encoded = await recording.arrayBuffer();
  signal.throwIfAborted();
  // Already in the final format.
  if (recording.type === "audio/wav") return encoded;
  const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const audio = await context.decodeAudioData(encoded);
  signal.throwIfAborted();
  return encodeVoiceWav(audio);
}
