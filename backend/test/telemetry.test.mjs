import assert from "node:assert/strict";
import test from "node:test";
import { parseTelemetry, sendTelemetry } from "../dist/tests/telemetry.js";

const usage = {
  installationId: "00000000-0000-4000-8000-000000000001",
  firstLaunchDate: "2026-01-01",
  date: "2026-01-02",
  activeSeconds: 360,
};

test("accepts legacy reports and forwards the desktop OS and Build version to OML", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 202 }));
  const reports = [usage, ...["windows", "macos", "linux"].map(os => ({ ...usage, os, buildVersion: "0.1.0" }))];
  for (const report of reports) {
    const parsed = parseTelemetry(report, usage.date);
    assert.deepEqual(parsed, report);
    await sendTelemetry(parsed, { NODE_ENV: "test", ONE_MINUTE_LOGS_API_KEY: "test" }, new AbortController().signal);
    const { logs } = JSON.parse(fetch.mock.calls.at(-1).arguments[1].body);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].eventName, "build.daily_usage");
    assert.deepEqual(logs[0].attributes, report);
  }
});

test("rejects partial, invalid and unexpected telemetry fields", () => {
  for (const fields of [
    { os: "linux" },
    { buildVersion: "1.2.3" },
    { os: "unknown", buildVersion: "1.2.3" },
    { os: "windows", buildVersion: "1.2.3 private data" },
    { os: "macos", buildVersion: 1 },
    { os: "linux", buildVersion: "1.2.3", hostname: "private" },
    { activeSeconds: -1 },
  ]) {
    assert.equal(parseTelemetry({ ...usage, ...fields }, usage.date), null);
  }
});
