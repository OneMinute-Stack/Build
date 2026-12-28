import { type Env, MAX_SECONDS, fail, readBody } from "./protocol.ts";

// Build sends canonical PCM WAV: mono, 16 kHz, signed 16-bit samples.
// Enforce duration from sample bytes, never from a client duration claim.
export function voiceSeconds(bytes: Uint8Array, contentType: string) {
  if (contentType !== "audio/wav") fail(415, "unsupported_audio");
  if (bytes.length <= 44) fail(400, "invalid_audio");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  const dataBytes = bytes.length - 44;
  if (tag(0) !== "RIFF" || view.getUint32(4, true) !== bytes.length - 8 || tag(8) !== "WAVE" ||
      tag(12) !== "fmt " || view.getUint32(16, true) !== 16 || view.getUint16(20, true) !== 1 ||
      view.getUint16(22, true) !== 1 || view.getUint32(24, true) !== 16000 ||
      view.getUint32(28, true) !== 32000 || view.getUint16(32, true) !== 2 ||
      view.getUint16(34, true) !== 16 || tag(36) !== "data" ||
      view.getUint32(40, true) !== dataBytes || dataBytes % 2 !== 0 || dataBytes > MAX_SECONDS * 32000)
    fail(400, "invalid_audio");
  return dataBytes / 32000;
}

export async function transcribeVoice(bytes: Uint8Array, env: Env, signal: AbortSignal) {
  const form = new FormData();
  form.set("model", "gpt-transcribe");
  form.set("file", new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "audio/wav" }), "dictation.wav");
  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST", headers: { Authorization: `Bearer ${env.OPENAI_API_KEY.trim()}` }, body: form,
    redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    fail(502, "transcription_unavailable");
  }
  const result = JSON.parse(new TextDecoder().decode(await readBody(
    new Request("https://response/", { method: "POST", body: response.body }), 1024 * 1024,
  )));
  if (typeof result.text !== "string") fail(502, "transcription_unavailable");
  return Response.json({ text: result.text.trim() ? result.text : null });
}
