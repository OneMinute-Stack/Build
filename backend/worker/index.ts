import { MAX_DIAGNOSTICS, parseDiagnostics, RetryLater, sendDiagnostics } from "./diagnostics.ts";
import { parseTelemetry, sendTelemetry } from "./telemetry.ts";
import { transcribeVoice, voiceSeconds } from "./voice.ts";
import { type Env, MAX_AUDIO, now, TOKEN_SECONDS, HttpError, fail, hash, ipKey, proof, readBody, sign, verify } from "./protocol.ts";
export { Guard } from "./guard.ts";

async function guard(env: Env, body: Record<string, unknown>) {
  const response = await env.GUARD.get(env.GUARD.idFromName("global-v1")).fetch("https://guard/", { method: "POST", body: JSON.stringify(body) });
  if (!response.ok) {
    const result = await response.json() as { error: string };
    fail(response.status, result.error);
  }
}
async function handle(request: Request, env: Env) {
  const url = new URL(request.url), path = url.pathname;
  if (request.method === "GET" && path === "/health") return Response.json({ status: "ok" });
  if (request.method !== "POST" || url.search) fail(404, "not_found");
  const ip = await ipKey(request, env);
  if (!(await env.AUTH_LIMIT.limit({ key: ip })).success) fail(429, "rate_limited");
  if (path === "/v1/auth/challenge" || path === "/v1/auth/token") {
    if (path.endsWith("/challenge")) {
      // Bootstrap and renewal share the stateless challenge flow; no installation registry.
      if (!(await env.REGISTRATION_LIMIT.limit({ key: ip })).success) fail(429, "rate_limited");
      const body = await readBody(request, 4096);
      const input = JSON.parse(new TextDecoder().decode(body));
      if (typeof input?.keyId !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(input.keyId)) fail(400, "invalid_key");
      return Response.json({ nonce: await sign(env, "build-challenge+jwt", { sub: input.keyId }, 60), time: now() });
    }
    const body = await readBody(request, 4096);
    const signed = await proof(request, env);
    if (typeof signed.payload.nonce !== "string" || signed.payload.bht !== await hash(body)) fail(401, "invalid_proof");
    const nonce = await verify(env, signed.payload.nonce, "build-challenge+jwt");
    if (nonce.sub !== signed.id) fail(401, "invalid_proof");
    if (!(await env.TOKEN_LIMIT.limit({ key: signed.id })).success) fail(429, "rate_limited");
    await guard(env, { action: "token", replay: `${signed.id}:${signed.payload.jti}`, nonce: nonce.jti });
    // The key for reports is stored without the system's credential protection. Its
    // tokens cannot use voice. Released clients send an empty object.
    const scope = JSON.parse(new TextDecoder().decode(body))?.scope;
    if (scope !== undefined && scope !== "reports") fail(400, "invalid_scope");
    return Response.json({ access_token: await sign(env, "at+jwt", { sub: signed.id, cnf: { jkt: signed.id }, scope: scope ? "telemetry:write diagnostics:write" : "voice:transcribe telemetry:write" }, TOKEN_SECONDS), expires_in: TOKEN_SECONDS, token_type: "DPoP" });
  }
  const voice = path === "/v1/voice/transcriptions", diagnostics = path === "/v1/diagnostics";
  if (!voice && !diagnostics && path !== "/v1/telemetry") fail(404, "not_found");
  const authorization = request.headers.get("authorization") || "";
  if (!authorization.startsWith("DPoP ") || authorization.length > 4096) fail(401, "unauthorized");
  const access = authorization.slice(5), claims = await verify(env, access, "at+jwt");
  const signed = await proof(request, env);
  const confirmation = claims.cnf as { jkt?: string } | undefined;
  if (claims.sub !== signed.id || confirmation?.jkt !== signed.id || signed.payload.ath !== await hash(access) ||
      typeof claims.scope !== "string" || !claims.scope.split(" ").includes(voice ? "voice:transcribe" : diagnostics ? "diagnostics:write" : "telemetry:write")) fail(401, "unauthorized");
  if (!(await (voice ? env.VOICE_LIMIT : diagnostics ? env.DIAGNOSTICS_LIMIT : env.TELEMETRY_LIMIT).limit({ key: signed.id })).success) fail(429, "rate_limited");
  // New keys are free. The address comes first, so one sender cannot use up the limit for everybody.
  if (diagnostics && (!(await env.DIAGNOSTICS_LIMIT.limit({ key: `address:${ip}` })).success ||
      !(await env.DIAGNOSTICS_TOTAL_LIMIT.limit({ key: "all" })).success)) fail(429, "rate_limited");
  const contentType = request.headers.get("content-type") || "";
  const voiceId = request.headers.get("x-voice-request-id") || "";
  if (signed.payload.ct !== contentType || (voice && (signed.payload.rid !== voiceId || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(voiceId)))) fail(401, "invalid_proof");
  const bytes = await readBody(request, voice ? MAX_AUDIO : diagnostics ? MAX_DIAGNOSTICS : 2048);
  const bodyHash = await hash(bytes);
  if (signed.payload.bht !== bodyHash) fail(401, "invalid_proof");
  if (voice && contentType === "audio/wav") {
    const ticket = crypto.randomUUID();
    const seconds = voiceSeconds(bytes, contentType);
    if (!env.OPENAI_API_KEY?.trim()) fail(503, "voice_not_configured");
    await guard(env, { action: "admit", id: signed.id, replay: `${signed.id}:${signed.payload.jti}`, voice, voiceId, ticket });
    await guard(env, { action: "consume", id: signed.id, ticket, voice, seconds });
    return transcribeVoice(bytes, env, request.signal);
  }
  if (voice) fail(415, "unsupported_audio");
  if (contentType !== "application/json") fail(415, "unsupported_content_type");
  const input = JSON.parse(new TextDecoder().decode(bytes));
  // Acknowledge discarded reports so an offline client never retries them in production.
  const discard = () => Response.json({ accepted: 0 }, { status: 202 });
  if (env.NODE_ENV === "production" && !env.ONE_MINUTE_LOGS_API_KEY?.trim()) fail(503, "telemetry_not_configured");
  if (diagnostics) {
    const batch = parseDiagnostics(input);
    if (!batch) fail(400, "invalid_diagnostics");
    // A test batch can also include generic symptoms such as unexpected_exit.
    if (env.NODE_ENV !== "production" || batch.events.some(event =>
      event.type === "BuildReleaseTest" || event.message === "Invalid test run." ||
      /^src\/e2e(?:\.rs:|\/)/.test(event.location ?? "")
    )) return discard();
    await guard(env, { action: "logs", kind: "diagnostics", logs: batch.events.length, id: signed.id, address: ip, replay: `${signed.id}:${signed.payload.jti}` });
    return sendDiagnostics(batch, signed.id, env, request.signal);
  }
  const payload = parseTelemetry(input);
  if (!payload) fail(400, "invalid_telemetry");
  if (env.NODE_ENV !== "production") return discard();
  await guard(env, { action: "logs", kind: "telemetry", logs: 1, id: signed.id, address: ip, replay: `${signed.id}:${signed.payload.jti}` });
  return sendTelemetry(payload, env, request.signal);
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const response = await handle(request, env);
      response.headers.set("cache-control", "no-store");
      return response;
    } catch (error) {
      const status = error instanceof HttpError ? error.status : error instanceof SyntaxError ? 400 :
        typeof error === "object" && error && "code" in error && String(error.code).startsWith("ERR_J") ? 401 : 503;
      const retry = error instanceof RetryLater ? error.seconds : status === 429 ? 60 : 0;
      // Only the type: messages can quote request data.
      if (status === 503 && !(error instanceof HttpError)) console.error("Unexpected failure", new URL(request.url).pathname, error instanceof Error ? error.name : typeof error);
      return Response.json({ error: error instanceof HttpError ? error.message : status === 401 ? "unauthorized" : "unavailable" }, { status, headers: { "cache-control": "no-store", ...(retry ? { "retry-after": String(retry) } : {}) } });
    }
  },
};
