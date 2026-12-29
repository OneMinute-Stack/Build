import { calculateJwkThumbprint, decodeProtectedHeader, importJWK, jwtVerify, SignJWT } from "jose";

export interface Env {
  GUARD: DurableObjectNamespace;
  AUTH_LIMIT: RateLimit;
  REGISTRATION_LIMIT: RateLimit;
  TOKEN_LIMIT: RateLimit;
  TELEMETRY_LIMIT: RateLimit;
  VOICE_LIMIT: RateLimit;
  DIAGNOSTICS_LIMIT: RateLimit;
  DIAGNOSTICS_TOTAL_LIMIT: RateLimit;
  AUTH_SIGNING_KEY: string;
  PUBLIC_ORIGIN: string;
  VOICE_ENABLED: string;
  OPENAI_API_KEY: string;
  ONE_MINUTE_LOGS_API_KEY: string;
  NODE_ENV: string;
}
export const MAX_AUDIO = 10 * 1024 * 1024;
export const MAX_SECONDS = 301;
export const VOICE_DAILY_SECONDS = 200 * 60;
export const VOICE_WEEKLY_SECONDS = 600 * 60;
export const TOKEN_SECONDS = 300;
/**
 * Logs that anyone can store per UTC day. Keys are free, so only the total protects the
 * allowance of the logging account. The released app sends up to 288 usage reports.
 */
export const DAILY_LOGS = {
  telemetry: { installation: 300, address: 5_000, total: 100_000 },
  diagnostics: { installation: 100, address: 500, total: 20_000 },
} as const;
export const now = () => Math.floor(Date.now() / 1000);
export function fail(status: number, code: string): never { throw new HttpError(status, code); }
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function key(value: string) {
  if (!/^[a-f0-9]{64,128}$/i.test(value || "")) fail(503, "not_configured");
  return new Uint8Array(value.match(/../g)!.map(byte => parseInt(byte, 16)));
}
export function origin(value: string) {
  const url = new URL(value);
  if (url.origin !== value || url.username || url.password ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)))) fail(503, "not_configured");
  return value;
}
export function b64(bytes: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
export const hash = async (value: Uint8Array | string) => b64(await crypto.subtle.digest("SHA-256", typeof value === "string" ? new TextEncoder().encode(value) : value as Uint8Array<ArrayBuffer>));
/** One IPv6 customer has at least a /64 network, and could use a new address for every request. */
export function network(ip: string) {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [left, right] = ip.split("::").map(part => part ? part.split(":") : []);
  const groups = right ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return groups.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(":");
}
export async function ipKey(request: Request, env: Env) {
  // This header is supplied by Cloudflare, not an arbitrary forwarded-for header.
  const ip = request.headers.get("CF-Connecting-IP");
  if (!ip) fail(403, "missing_client_address");
  const hmac = await crypto.subtle.importKey("raw", key(env.AUTH_SIGNING_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64(await crypto.subtle.sign("HMAC", hmac, new TextEncoder().encode(`${Math.floor(now() / 86400)}:${network(ip)}`)));
}
export async function readBody(request: Request, limit: number) {
  if (request.headers.has("content-encoding")) fail(415, "unsupported_encoding");
  if (Number(request.headers.get("content-length")) > limit) fail(413, "body_too_large");
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { await reader.cancel(); fail(413, "body_too_large"); }
    chunks.push(value);
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}
export async function sign(env: Env, type: string, claims: Record<string, unknown>, seconds: number) {
  return new SignJWT(claims).setProtectedHeader({ alg: "HS256", typ: type })
    .setIssuer(origin(env.PUBLIC_ORIGIN)).setAudience("build-backend")
    .setIssuedAt().setExpirationTime(now() + seconds).setJti(crypto.randomUUID()).sign(key(env.AUTH_SIGNING_KEY));
}
export async function verify(env: Env, token: string, type: string) {
  return (await jwtVerify(token, key(env.AUTH_SIGNING_KEY), {
    algorithms: ["HS256"], typ: type, issuer: origin(env.PUBLIC_ORIGIN), audience: "build-backend",
    requiredClaims: ["exp", "iat", "jti"], maxTokenAge: type === "build-challenge+jwt" ? 60 : TOKEN_SECONDS,
  })).payload;
}
export async function proof(request: Request, env: Env) {
  const token = request.headers.get("dpop") || "";
  if (token.length > 4096) fail(401, "invalid_proof");
  let header: ReturnType<typeof decodeProtectedHeader>;
  try { header = decodeProtectedHeader(token); } catch { fail(401, "invalid_proof"); }
  const jwk = header.jwk;
  if (header.alg !== "EdDSA" || !jwk || jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || "d" in jwk ||
      typeof jwk.x !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(jwk.x)) fail(401, "invalid_proof");
  const publicKey = { kty: "OKP", crv: "Ed25519", x: jwk.x };
  const { payload } = await jwtVerify(token, await importJWK(publicKey, "EdDSA"), {
    algorithms: ["EdDSA"], typ: "dpop+jwt", requiredClaims: ["iat", "jti", "htm", "htu"], maxTokenAge: 60, clockTolerance: 5,
  });
  const url = new URL(request.url);
  if (url.search || payload.htm !== request.method || payload.htu !== origin(env.PUBLIC_ORIGIN) + url.pathname ||
      typeof payload.iat !== "number" || payload.iat > now() + 5 ||
      typeof payload.jti !== "string" || !/^[a-f0-9-]{36}$/i.test(payload.jti)) fail(401, "invalid_proof");
  return { payload, id: await calculateJwkThumbprint(publicKey, "sha256") };
}
