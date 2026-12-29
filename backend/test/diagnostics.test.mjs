import assert from "node:assert/strict";
import test from "node:test";
import { parseDiagnostics, RetryLater, sendDiagnostics, toLogs } from "../dist/tests/diagnostics.js";

const env = { NODE_ENV: "test", ONE_MINUTE_LOGS_API_KEY: "test" };
const now = Date.parse("2026-12-30T12:00:00Z");
const event = {
  id: "00000000-0000-4000-8000-000000000001", kind: "startup", type: "webview", at: now - 60_000, version: "0.1.2",
  role: "app", phase: "launch", code: "0x80070002", location: "tauri-2.13.0/src/app.rs:1234", message: "failed to create the window",
};
const batch = (change = {}, outer = {}) => ({ os: "windows", arch: "x86_64", osVersion: "10.0.19045", signed: false, events: [{ ...event, ...change }], ...outer });

test("turns a report into one log with a fixed name and message", async () => {
  const [log] = await toLogs(parseDiagnostics(batch()), "key", env, now);
  assert.equal(log.eventName, "system.startup.failed");
  assert.equal(log.message, "Build did not start: webview");
  assert.equal(log.level, "error");
  assert.equal(log.serviceName, "build-desktop");
  assert.equal(log.timestamp, "2026-12-30T12:00:00.000Z");
  assert.equal(log.attributes["build.occurred_at"], "2026-12-30T11:59:00.000Z");
  assert.deepEqual(log.resource, { "service.version": "0.1.2", "os.type": "windows", "host.arch": "x86_64", "os.version": "10.0.19045" });
  assert.match(log.attributes["build.installation"], /^[\w-]{22}$/);
  assert.doesNotMatch(JSON.stringify(log), /"key"/, "the signing identity stays in the Worker");
});

test("marks a forced exit as a warning and ignores an impossible clock", async () => {
  const [log] = await toLogs(parseDiagnostics(batch({ kind: "session", type: "unexpected_exit", at: now + 86400_000 })), "key", env, now);
  assert.equal(log.level, "warn");
  assert.equal("build.occurred_at" in log.attributes, false);
});

test("refuses everything outside the agreed fields", () => {
  assert.ok(parseDiagnostics(batch({ kind: "interface", type: "TypeError", location: "index-Ab12_x.js:1:34567", message: undefined, code: undefined })));
  for (const change of [
    { kind: "chat" }, { kind: "constructor" }, { type: "could not open file" }, { type: "user_84123" }, { type: "" },
    { location: "/Users/someone/project/app.rs:1" }, { location: "C:/Users/x.rs:1" }, { location: "../secret.rs:1" }, { location: "app.rs" },
    { message: "open /Users/someone failed" }, { message: "mail a@b.c" }, { message: "token 12345" }, { message: "x".repeat(201) }, { message: "два" },
    { code: "80070002" }, { version: "0.1.2 beta" }, { role: "browser" }, { at: "yesterday" }, { id: "1" }, { path: "extra" },
  ]) assert.equal(parseDiagnostics(batch(change)), null, JSON.stringify(change));
  for (const outer of [{ os: "beos" }, { hostname: "private" }, { events: [] }, { events: Array(21).fill(event) }, { osVersion: "a/b" }, { signed: "yes" }])
    assert.equal(parseDiagnostics(batch({}, outer)), null, JSON.stringify(outer));
  for (const value of [null, [], "text", 1]) assert.equal(parseDiagnostics(value), null);
});

test("asks the desktop to wait when the logs cannot be stored", async t => {
  let reply;
  t.mock.method(globalThis, "fetch", async () => { if (reply) return new Response(null, { status: reply }); throw new TypeError("offline"); });
  const send = () => sendDiagnostics(parseDiagnostics(batch()), "key", env, new AbortController().signal);
  const wait = async () => { const error = await send().catch(value => value); assert.ok(error instanceof RetryLater); return [error.status, error.seconds]; };
  reply = 202; assert.equal((await send()).status, 202);
  reply = 403; assert.deepEqual(await wait(), [503, 21600]);
  reply = 500; assert.deepEqual(await wait(), [503, 300]);
  reply = 0; assert.deepEqual(await wait(), [503, 300]);
});
