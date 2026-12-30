import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";
import { calculateJwkThumbprint, exportJWK, generateKeyPair, SignJWT } from "jose";

registerHooks({
  resolve: (specifier, context, next) => specifier === "cloudflare:workers"
    ? { url: "data:text/javascript,export class DurableObject{constructor(ctx,env){this.ctx=ctx;this.env=env}}", shortCircuit: true }
    : next(specifier, context),
});
const { default: worker, Guard } = await import("../dist/tests/index.js");
const { DAILY_LOGS, hash, network } = await import("../dist/tests/protocol.js");

/** The Worker with real daily limits. Only the limits per minute are open. */
function service() {
  let rows = new Map();
  const storage = {
    kv: { get: key => rows.get(key), put: (key, value) => rows.set(key, value), delete: key => rows.delete(key) },
    transactionSync(run) { const before = new Map(rows); try { run(); } catch (error) { rows = before; throw error; } },
    getAlarm: async () => 1,
  };
  const open = { limit: async () => ({ success: true }) };
  const env = {
    AUTH_LIMIT: open, REGISTRATION_LIMIT: open, TOKEN_LIMIT: open, TELEMETRY_LIMIT: open, VOICE_LIMIT: open, DIAGNOSTICS_LIMIT: open, DIAGNOSTICS_TOTAL_LIMIT: open,
    AUTH_SIGNING_KEY: "ab".repeat(32), PUBLIC_ORIGIN: "https://build.test", VOICE_ENABLED: "1", NODE_ENV: "production", ONE_MINUTE_LOGS_API_KEY: "test",
  };
  const object = new Guard({ storage }, env);
  env.GUARD = { idFromName: () => 1, get: () => ({ fetch: (url, init) => object.fetch(new Request(url, init)) }) };
  const post = (path, body, headers = {}, ip = "192.0.2.1") =>
    worker.fetch(new Request(env.PUBLIC_ORIGIN + path, { method: "POST", body, headers: { "content-type": "application/json", "cf-connecting-ip": ip, ...headers } }), env);
  return { env, post, fill: (key, value) => rows.set(key, { value, expires: Infinity }), rows: () => rows };
}
async function installation({ env, post }) {
  const { publicKey, privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
  const { kty, crv, x } = await exportJWK(publicKey), jwk = { kty, crv, x };
  const id = await calculateJwkThumbprint(jwk);
  const signed = async (path, body, claims) => new SignJWT({ htm: "POST", htu: env.PUBLIC_ORIGIN + path, jti: randomUUID(), bht: await hash(body), ct: "application/json", ...claims })
    .setProtectedHeader({ alg: "EdDSA", typ: "dpop+jwt", jwk }).setIssuedAt().sign(privateKey);
  const { nonce } = await (await post("/v1/auth/challenge", JSON.stringify({ keyId: id }))).json();
  const body = '{"scope":"reports"}';
  const { access_token } = await (await post("/v1/auth/token", body, { dpop: await signed("/v1/auth/token", body, { nonce }) })).json();
  const request = async (path, value) => {
    const body = JSON.stringify(value);
    return [path, body, { authorization: `DPoP ${access_token}`, dpop: await signed(path, body, { ath: await hash(access_token) }) }];
  };
  return { id, request, send: async (path, value, ip) => (await post(...await request(path, value), ip)).status };
}
const report = count => ({ os: "macos", arch: "aarch64", events: Array.from({ length: count }, () => ({
  id: randomUUID(), kind: "session", type: "panic", at: Date.now(), version: "0.1.2", role: "app", phase: "ready",
})) });
const usage = { installationId: "00000000-0000-4000-8000-000000000001", firstLaunchDate: "2026-01-01", date: "2026-01-02", activeSeconds: 1 };

test("one installation, one address and everybody together have a daily maximum", async t => {
  let stored = 0;
  t.mock.method(globalThis, "fetch", async (_url, { body }) => { stored += JSON.parse(body).logs.length; return new Response(null, { status: 202 }); });
  const app = service(), limits = DAILY_LOGS.diagnostics;
  const first = await installation(app);
  for (let sent = 0; sent < limits.installation; sent += 20) assert.equal(await first.send("/v1/diagnostics", report(20)), 202);
  assert.equal(await first.send("/v1/diagnostics", report(1)), 429);
  assert.equal(stored, limits.installation);
  // New keys from the same address get what is left of the address.
  while (stored < limits.address) assert.equal(await (await installation(app)).send("/v1/diagnostics", report(20)), 202);
  const next = await installation(app);
  assert.equal(await next.send("/v1/diagnostics", report(1)), 429);
  assert.equal(await next.send("/v1/diagnostics", report(1), "192.0.2.2"), 202, "other addresses are not affected");

  const day = Math.floor(Date.now() / 86400_000);
  for (const [kind, path, value] of [["diagnostics", "/v1/diagnostics", report(1)], ["telemetry", "/v1/telemetry", usage]]) {
    app.fill(`${kind}-total:${day}`, DAILY_LOGS[kind].total - 1);
    assert.equal(await (await installation(app)).send(path, value, "192.0.2.3"), 202);
    const before = stored, size = app.rows().size;
    const late = await installation(app);
    assert.equal(await late.send(path, value, "192.0.2.4"), 429);
    assert.equal(stored, before);
    assert.equal([...app.rows().keys()].some(key => key.startsWith(`${kind}-installation:${late.id}`)), false, `a refused request leaves nothing behind (${size})`);
  }
});

test("a copied request is refused", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 202 }));
  const app = service(), one = await installation(app);
  for (const [path, value] of [["/v1/diagnostics", report(1)], ["/v1/telemetry", usage]]) {
    const copied = await one.request(path, value);
    assert.equal((await app.post(...copied)).status, 202);
    assert.equal((await app.post(...copied)).status, 429);
  }
});

test("an IPv6 network counts as one address", () => {
  assert.equal(network("192.0.2.1"), "192.0.2.1");
  for (const ip of ["2001:db8:1:2::1", "2001:db8:1:2:ffff:1:2:3", "2001:0db8:0001:0002::"]) assert.equal(network(ip), "2001:db8:1:2");
  assert.equal(network("2001:db8::1"), "2001:db8:0:0");
  assert.notEqual(network("2001:db8:1:3::1"), network("2001:db8:1:2::1"));
});

test("malformed requests are refused without a log entry", async t => {
  const log = t.mock.method(console, "error", () => {});
  const { post } = service(), part = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  for (const body of ["null", "{", "5", "[]", ""]) assert.equal((await post("/v1/auth/challenge", body)).status, 400);
  for (const dpop of ["", "x", "a.b.c", `${part(null)}.${part({})}.x`, `${part({ alg: "EdDSA" })}.${part({})}.x`])
    assert.equal((await post("/v1/auth/token", "{}", { dpop })).status, 401, dpop);
  for (const authorization of ["", "DPoP x", "Bearer x"]) assert.equal((await post("/v1/diagnostics", "{}", { authorization })).status, 401);
  assert.equal(log.mock.callCount(), 0);
});

test("development and E2E reports are discarded before OML and daily quotas", async t => {
  const send = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 202 }));
  const app = service(), client = await installation(app);
  for (const mode of ["development", "test", "staging", undefined]) {
    app.env.NODE_ENV = mode;
    assert.equal(await client.send("/v1/telemetry", usage), 202);
    assert.equal(await client.send("/v1/diagnostics", report(1)), 202);
  }
  app.env.NODE_ENV = "production";
  for (const marker of [{ type: "BuildReleaseTest" }, { location: "src/e2e.rs:77" }, { message: "Invalid test run." }]) {
    const batch = report(2);
    Object.assign(batch.events[1], marker);
    assert.equal(await client.send("/v1/diagnostics", batch), 202);
  }
  assert.equal(send.mock.callCount(), 0);
  assert.equal([...app.rows().keys()].some(key => key.includes("-total:")), false);
  assert.equal(await client.send("/v1/telemetry", usage), 202);
  assert.equal(await client.send("/v1/diagnostics", report(1)), 202);
  assert.equal(send.mock.callCount(), 2);
});
