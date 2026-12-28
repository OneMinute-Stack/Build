import { type Env, fail } from "./protocol.ts";

export type TelemetryPayload = {
  installationId: string;
  firstLaunchDate: string;
  date: string;
  activeSeconds: number;
};

const fields = new Set([
  "installationId",
  "firstLaunchDate",
  "date",
  "activeSeconds",
]);
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
  );
}

export function parseTelemetry(
  value: unknown,
  today = new Date().toISOString().slice(0, 10),
): TelemetryPayload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const payload = value as Record<string, unknown>;
  if (
    Object.keys(payload).length !== fields.size ||
    Object.keys(payload).some((key) => !fields.has(key))
  )
    return null;
  const { installationId, firstLaunchDate, date, activeSeconds } = payload;
  if (typeof installationId !== "string" || !uuid.test(installationId))
    return null;
  if (
    !isDate(firstLaunchDate) ||
    !isDate(date) ||
    firstLaunchDate > date ||
    date > today
  )
    return null;
  if (
    typeof activeSeconds !== "number" ||
    !Number.isInteger(activeSeconds) ||
    activeSeconds < 0 ||
    activeSeconds > 86400
  )
    return null;
  return {
    installationId: installationId.toLowerCase(),
    firstLaunchDate,
    date,
    activeSeconds,
  };
}

// Same ingestion contract as the existing OML SDK, using the Worker's native fetch.
export async function sendTelemetry(payload: TelemetryPayload, env: Env, signal: AbortSignal) {
  const response = await fetch("https://api.oneminutelogs.com/api/v2/logs/send", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": env.ONE_MINUTE_LOGS_API_KEY.trim(),
      "x-app-name": "OneMinute Build",
      "x-env": env.NODE_ENV,
    },
    body: JSON.stringify({ logs: [{
      projectName: "OneMinute Build",
      serviceName: "OneMinute Build",
      environment: env.NODE_ENV,
      level: "info",
      message: "Build daily active usage",
      eventName: "build.daily_usage",
      timestamp: new Date().toISOString(),
      attributes: payload,
      resource: { "process.runtime.name": "workerd" },
      scope: { name: "oneminute-build-worker", version: "0.1.0" },
    }] }),
    redirect: "manual",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  });
  await response.body?.cancel();
  if (!response.ok) fail(502, "telemetry_unavailable");
  return Response.json({ accepted: true }, { status: 202 });
}
