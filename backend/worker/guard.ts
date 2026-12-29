import { DurableObject } from "cloudflare:workers";
import { DAILY_LOGS, type Env, HttpError, MAX_SECONDS, VOICE_DAILY_SECONDS, VOICE_WEEKLY_SECONDS, now } from "./protocol.ts";

type Entry = { value: number; expires: number };
const CLEANUP_INTERVAL_MS = 5 * 60_000;

// Strict accounting stays inside this object's storage; native bindings throttle requests.
export class Guard extends DurableObject<Env> {
  private take(key: string, amount: number, limit: number, expires: number, time: number) {
    const entry = this.ctx.storage.kv.get<Entry>(key);
    const value = entry && (!entry.expires || entry.expires > time) ? entry.value : 0;
    if (value + amount > limit) throw new HttpError(429, "limit_reached");
    this.ctx.storage.kv.put(key, { value: value + amount, expires });
  }

  // Native DO storage has no per-key TTL. Sweep bounded pages without loading the whole store.
  async alarm() {
    let startAfter: string | undefined;
    let pending = false;
    for (;;) {
      const entries = await this.ctx.storage.transaction(async tx => {
        const page = await tx.list<Entry>({ startAfter, limit: 128 });
        const expired = [...page].filter(([, entry]) => entry.expires > 0 && entry.expires <= now()).map(([key]) => key);
        if (expired.length) await tx.delete(expired);
        return page;
      });
      pending ||= [...entries.values()].some(entry => entry.expires > now());
      if (entries.size < 128) break;
      startAfter = [...entries.keys()].at(-1);
    }
    // A request during cleanup may already have scheduled the next alarm.
    if (pending && await this.ctx.storage.getAlarm() === null)
      await this.ctx.storage.setAlarm(Date.now() + CLEANUP_INTERVAL_MS);
  }
  async fetch(request: Request): Promise<Response> {
    try {
      const input = (await request.json()) as {
        action: string;
        id?: string;
        replay?: string;
        nonce?: string;
        voiceId?: string;
        voice?: boolean;
        ticket?: string;
        seconds?: number;
        kind?: keyof typeof DAILY_LOGS;
        address?: string;
        logs?: number;
      };
      const time = now(),
        day = Math.floor(time / 86400),
        // Calendar weeks begin Monday at 00:00 UTC; the Unix epoch was a Thursday.
        week = Math.floor((time + 3 * 86400) / 604800);
      this.ctx.storage.transactionSync(() => {
        if (input.action === "token") {
          this.take(`proof:${input.replay}`, 1, 1, time + 120, time);
          this.take(`challenge:${input.nonce}`, 1, 1, time + 120, time);
        } else if (input.action === "logs") {
          const limits = DAILY_LOGS[input.kind!], logs = input.logs!, tomorrow = (day + 1) * 86400;
          this.take(`proof:${input.replay}`, 1, 1, time + 120, time);
          // A refused request rolls all of these back.
          this.take(`${input.kind}-address:${input.address}:${day}`, logs, limits.address, tomorrow, time);
          this.take(`${input.kind}-installation:${input.id}:${day}`, logs, limits.installation, tomorrow, time);
          this.take(`${input.kind}-total:${day}`, logs, limits.total, tomorrow, time);
        } else if (input.action === "admit") {
          this.take(`proof:${input.replay}`, 1, 1, time + 120, time);
          if (input.voice) {
            if (this.env.VOICE_ENABLED !== "1")
              throw new HttpError(503, "voice_disabled");
            this.take(
              `voice-id:${input.id}:${input.voiceId}`,
              1,
              1,
              time + 86400,
              time,
            );
          }
          this.ctx.storage.kv.put(`ticket:${input.ticket}`, { value: 1, expires: time + 180 });
        } else if (input.action === "consume") {
          const ticketKey = `ticket:${input.ticket}`;
          const ticket = this.ctx.storage.kv.get<Entry>(ticketKey);
          if (!ticket || ticket.expires <= time) throw new HttpError(409, "replayed_request");
          this.ctx.storage.kv.delete(ticketKey);
          if (input.voice) {
            if (this.env.VOICE_ENABLED !== "1") throw new HttpError(503, "voice_disabled");
            if (typeof input.seconds !== "number" || !Number.isFinite(input.seconds) || input.seconds <= 0 || input.seconds > MAX_SECONDS)
              throw new HttpError(400, "invalid_duration");
            // The Worker validates PCM sample bytes. Round up to avoid undercounting partial seconds.
            const seconds = Math.ceil(input.seconds);
            this.take(`voice-seconds:${input.id}:${day}`, seconds, VOICE_DAILY_SECONDS, (day + 1) * 86400, time);
            this.take(`voice-week-seconds:${input.id}:${week}`, seconds, VOICE_WEEKLY_SECONDS, (week + 1) * 604800 - 3 * 86400, time);
            // Quotas and one-use admission commit together before the provider call. Never refund ambiguous failures.
          }
        } else throw new HttpError(400, "invalid_action");
      });
      if (await this.ctx.storage.getAlarm() === null)
        await this.ctx.storage.setAlarm(Date.now() + CLEANUP_INTERVAL_MS);
      return Response.json({ ok: true });
    } catch (error) {
      return Response.json(
        { error: error instanceof HttpError ? error.message : "unavailable" },
        { status: error instanceof HttpError ? error.status : 503 },
      );
    }
  }
}
