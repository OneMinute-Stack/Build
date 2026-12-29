import { type Env, HttpError, hash } from "./protocol.ts";

// The complete vocabulary. Anything else is refused, so a client can never add
// a new event name, attribute or free text to the logs.
const events = {
  startup: { name: "system.startup.failed", text: "Build did not start", level: "error" },
  session: { name: "system.session.failed", text: "Build stopped unexpectedly", level: "error" },
  webview: { name: "system.webview.failed", text: "The interface process stopped", level: "error" },
  interface: { name: "system.interface.failed", text: "The interface reported an error", level: "error" },
  update: { name: "system.update.failed", text: "An update was not installed", level: "error" },
} as const;

type Kind = keyof typeof events;
export type DiagnosticEvent = {
  id: string;
  kind: Kind;
  type: string;
  at: number;
  version: string;
  role: "app" | "agent-worker";
  phase: "launch" | "window" | "page" | "ready";
  code?: string;
  location?: string;
  message?: string;
};
export type DiagnosticBatch = {
  os: "windows" | "macos" | "linux";
  arch: string;
  osVersion?: string;
  signed?: boolean;
  events: DiagnosticEvent[];
};

export const MAX_DIAGNOSTICS = 32 * 1024;
const MAX_EVENTS = 20;
const MAX_AGE = 8 * 86400_000;
const QUOTA_PAUSE = 6 * 3600;

type Check = (value: unknown) => boolean;
const text = (pattern: RegExp): Check => value => typeof value === "string" && pattern.test(value);
const one = (...values: string[]): Check => value => typeof value === "string" && values.includes(value);

const batchFields: Record<string, Check> = {
  os: one("windows", "macos", "linux"),
  arch: text(/^[a-z0-9_]{1,16}$/),
  osVersion: text(/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/),
  signed: value => typeof value === "boolean",
  events: value => Array.isArray(value) && value.length > 0 && value.length <= MAX_EVENTS,
};
const eventFields: Record<string, Check> = {
  id: text(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
  kind: value => typeof value === "string" && Object.hasOwn(events, value),
  // An identifier such as `unexpected_exit` or `TypeError`, never a sentence.
  type: value => text(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)(value) && !/\d{4}/.test(value as string),
  at: Number.isSafeInteger,
  version: text(/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/),
  role: one("app", "agent-worker"),
  phase: one("launch", "window", "page", "ready"),
  code: text(/^0x[0-9A-F]{8}$/),
  // `crate-1.2.3/src/file.rs:12` or `index-Ab12.js:1:345`. Absolute paths do not match.
  location: text(/^(?!.*\.\.)[A-Za-z0-9_@+-][A-Za-z0-9_@+./-]{0,150}(?::\d{1,9}){1,2}$/),
  // Only fixed texts from Build's own source code, without anything that looks like a path, address or number.
  message: value => text(/^[ -~]{1,200}$/)(value) && !/[\\/@]|\d{4}/.test(value as string),
};
const optional = new Set(["osVersion", "signed", "code", "location", "message"]);

function matches(value: unknown, fields: Record<string, Check>) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).every(key => Object.hasOwn(fields, key)) &&
    Object.entries(fields).every(([key, check]) => record[key] === undefined ? optional.has(key) : check(record[key]));
}

export function parseDiagnostics(value: unknown): DiagnosticBatch | null {
  if (!matches(value, batchFields)) return null;
  const batch = value as DiagnosticBatch;
  return batch.events.every(event => matches(event, eventFields)) ? batch : null;
}

export async function toLogs(batch: DiagnosticBatch, installation: string, env: Env, now = Date.now()) {
  // Counts affected installations without exposing the key that signs requests.
  const anonymous = (await hash(`diagnostics:${installation}`)).slice(0, 22);
  return batch.events.map(event => {
    const { name, text, level } = events[event.kind];
    // A wrong device clock must not place an event in the future or beyond retention.
    const plausible = event.at <= now + 300_000 && event.at >= now - MAX_AGE;
    return {
      projectName: "OneMinute Build",
      serviceName: "build-desktop",
      environment: env.NODE_ENV,
      // Being closed by force looks the same as some crashes.
      level: event.type === "unexpected_exit" ? "warn" : level,
      message: `${text}: ${event.type}`,
      eventName: name,
      // Alerts and baselines look at arrival, because reports can wait for days while offline.
      timestamp: new Date(now).toISOString(),
      attributes: {
        "error.type": event.type,
        "build.event_id": event.id,
        "build.installation": anonymous,
        "build.role": event.role,
        "build.phase": event.phase,
        ...(plausible && { "build.occurred_at": new Date(event.at).toISOString() }),
        ...(batch.signed !== undefined && { "build.signed": batch.signed }),
        ...(event.code && { "error.code": event.code }),
        ...(event.location && { "code.location": event.location }),
        ...(event.message && { "error.message": event.message }),
      },
      resource: {
        "service.version": event.version,
        "os.type": batch.os,
        "host.arch": batch.arch,
        ...(batch.osVersion && { "os.version": batch.osVersion }),
      },
      scope: { name: "oneminute-build-worker", version: "0.1.0" },
    };
  });
}

/** Tells the desktop to keep its reports and try again later. */
export class RetryLater extends HttpError {
  constructor(public seconds: number) { super(503, "diagnostics_unavailable"); }
}

export async function sendDiagnostics(batch: DiagnosticBatch, installation: string, env: Env, signal: AbortSignal) {
  const response = await fetch("https://api.oneminutelogs.com/api/v2/logs/send", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": env.ONE_MINUTE_LOGS_API_KEY.trim(),
      "x-app-name": "OneMinute Build",
      "x-env": env.NODE_ENV,
    },
    body: JSON.stringify({ logs: await toLogs(batch, installation, env) }),
    redirect: "manual",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  }).catch(() => null);
  await response?.body?.cancel();
  if (response?.ok) return Response.json({ accepted: batch.events.length }, { status: 202 });
  // 403 means that the plan's monthly allowance is used up. More requests would not help.
  throw new RetryLater(response?.status === 403 ? QUOTA_PAUSE : 300);
}
