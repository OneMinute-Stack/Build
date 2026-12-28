import { invoke } from "@tauri-apps/api/core";
import { VOICE_ERROR } from "./recording";

const messages: Record<string, string> = {
  "voice-credential-access": "Build couldn’t access its saved voice credential. Unlock your secure storage, or authorize access once if this app’s signing identity changed.",
  "voice-development-signing": "This macOS development build needs a stable Apple signing identity before voice can connect. Run pnpm dev:macos:setup and restart through pnpm tauri dev.",
  "voice-credential-signing": "This copy of Build isn’t signed correctly. Install an official signed build to reconnect voice. Your saved credential has not been changed.",
  "voice-credential-invalid": "Build’s saved voice credential could not be read. It has been preserved; reconnecting must not reset your installation or usage limits.",
};
export function voiceFailure(error: unknown) {
  const code = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const known = Object.prototype.hasOwnProperty.call(messages, code);
  return { message: known ? messages[code] : VOICE_ERROR, recoverable: code === "voice-credential-access", persistent: known };
}
export function prepareVoice(authorize = false) {
  return invoke<void>("voice_prepare", { authorize });
}
export function preserveVoiceFailure(error: unknown) {
  const code = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return new Error(Object.prototype.hasOwnProperty.call(messages, code) ? code : VOICE_ERROR);
}
