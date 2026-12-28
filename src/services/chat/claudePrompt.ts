// The live SDK and the session reader use different names for runtime notes.
// A queued human prompt, including an image-only one, still starts a turn.
export function isClaudePrompt(event: Record<string, any>) {
  if (event.type !== "user" || event.isMeta === true || event.is_meta === true ||
      event.isSynthetic === true || event.isCompactSummary === true) return false;
  const origin = event.origin?.kind ?? event.origin;
  if (origin === "task-notification" || (event.isQueuedCommand === true && origin != null &&
      origin !== "human" && origin !== "user")) return false;
  const content = event.message?.content;
  return typeof content === "string" || Array.isArray(content) &&
    content.some(block => block.type === "text" || block.type === "image");
}
