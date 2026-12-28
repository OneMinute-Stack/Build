import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelPhone, phoneEngine, phonePlatforms, type Phone, type PhoneAction, type PhoneProgress, type PhoneSession, type PhoneState, type Platform,
} from "../services/phoneEngine";

const labels = {
  check: "Checking your phone", install: "Setting up", pair: "Getting ready", connect: "Connecting", disconnect: "Disconnecting", forget: "Removing",
};

/** The user's own phones of one platform. One of them can be connected at a time. */
export function usePhone(platform: Platform, active: boolean, watching: boolean) {
  const [phones, setPhones] = useState<Phone[]>([]);
  const [current, setCurrent] = useState<string>(); // Empty while adding a phone.
  const [host, setHost] = useState<string>(); // This computer's name, as the phone shows it.
  const [state, setState] = useState<PhoneState["state"]>();
  const [session, setSession] = useState<PhoneSession | null>(null);
  const [progress, setProgress] = useState<PhoneProgress>();
  const [error, setError] = useState("");
  const job = useRef<Promise<unknown> | null>(null);

  const apply = useCallback((result: PhoneState) => {
    setState(result.state);
    // The same session keeps its picture.
    setSession(old => result.state !== "running" ? null : old?.token === result.token ? old : result);
    if (result.state === "running") setCurrent(result.id);
    if ("phones" in result) setPhones(result.phones);
    if ("name" in result && result.state !== "running") setHost(result.name);
    if (result.state === "lost") setError(result.error);
    return result;
  }, []);
  const run = useCallback(async (action: PhoneAction, id?: string): Promise<PhoneState | undefined> => {
    if (job.current) {
      await cancelPhone(platform);
      await job.current;
    }
    setProgress({ label: labels[action] });
    setError("");
    if (action !== "check") setSession(old => action === "forget" && old?.id !== id ? old : null);
    const work = phoneEngine(platform, action, id, setProgress).then(apply, cause => {
      if (action === "forget") return undefined; // The question on screen says so, and a connected phone stays connected.
      setSession(null);
      setError(String(cause));
      return undefined;
    }).finally(() => {
      job.current = null;
      setProgress(undefined);
    });
    job.current = work;
    return work;
  }, [platform, apply]);

  const connect = useCallback(async (id: string) => {
    setCurrent(id);
    await run("connect", id);
  }, [run]);
  const add = useCallback(async (install = false) => {
    setCurrent(undefined);
    if (install && (await run("install"))?.state !== "ready") return;
    const result = await run("pair");
    if (result?.state !== "paired") return;
    const { phone } = result;
    setPhones(old => [...old.filter(other => other.id !== phone.id), phone]);
    await connect(phone.id);
  }, [run, connect]);
  /** Resolves with whether the phone is gone from the list. */
  const forget = useCallback(async (id: string) => {
    const result = await run("forget", id);
    return !!result && result.state !== "cancelled";
  }, [run]);
  const reopen = useCallback(async () => {
    const result = await run("check");
    if (result?.state === "asleep" && current) await connect(current);
  }, [run, connect, current]);
  /** The picture stopped. Ask the engine why, or start the picture again if the phone is still there. */
  const ended = useCallback(async (reason?: string) => {
    setSession(null);
    await new Promise(resolve => setTimeout(resolve, 800));
    const result = await run("check");
    if (result?.state === "running" && reason) {
      setSession(null);
      setError(reason);
    }
  }, [run]);
  /** The picture has a problem, but may recover by itself. Only step in if the phone is gone. */
  const verify = useCallback(async () => {
    if (job.current) return;
    const result = await phoneEngine(platform, "check").catch(() => null);
    if (result && result.state !== "running" && !job.current) apply(result);
  }, [platform, apply]);

  useEffect(() => {
    if (!phonePlatforms.includes(platform)) return;
    // Lists the paired phones as soon as Devices opens.
    void run("check").then(result => {
      if (result?.state === "asleep" || result?.state === "lost") void run("check");
    });
    return () => void cancelPhone(platform);
  }, [run, platform]);
  const wasRunning = useRef(false), pairing = useRef(false);
  wasRunning.current = !!session;
  pairing.current = !!progress?.pairing;
  useEffect(() => {
    if (active && watching && wasRunning.current) void reopen();
    // Nobody can follow the steps any more after choosing another device.
    if (!active && pairing.current) void cancelPhone(platform);
  }, [active, watching]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    platform, phones, phone: phones.find(({ id }) => id === current), host, state, session, progress, error, connect, add, forget, ended, verify,
    cancel: () => void cancelPhone(platform),
    disconnect: () => run("disconnect"),
  };
}

export type PhoneConnection = ReturnType<typeof usePhone>;
export type PhoneConnections = Record<Platform, PhoneConnection>;
