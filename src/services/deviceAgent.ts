import { previewAgent, type PreviewToolHandler } from "./browserPreview";
import { deviceInput, pauseDevice, type DeviceScreen } from "./deviceInput";
import { chooseDevice, createDeviceMessage, deviceRequest, deviceTargets, resolveDeviceIds, type DeviceTarget } from "./deviceTargets";

export type DeviceControl = {
  target: DeviceTarget;
  owner: string;
  key: string;
  screen?: DeviceScreen;
  token?: string;
  error?: string;
};

type Turn = DeviceControl & { access: AbortController; signal: AbortSignal; approved: boolean; mentions: string[] };

export function createDeviceAgent(
  workspace: string, show: (control: DeviceControl, foreground: boolean) => void, finish: (taken: boolean) => void,
) {
  const revoked = new WeakSet<AbortSignal>();
  let current: Turn | undefined;

  function release(turn: Turn, taken = false) {
    if (taken) revoked.add(turn.signal);
    turn.access.abort(Error("Device control ended. Stop device actions for this turn."));
    if (current !== turn) return;
    if (taken) {
      turn.screen?.client.cancelInput?.();
      turn.screen?.iphone?.stream.cancelInput();
    }
    current = undefined;
    finish(taken);
    void deviceRequest({ action: "release", key: turn.key }).catch(() => {});
  }

  async function ready(turn: Turn, timeout: number) {
    const end = Date.now() + timeout;
    while (!turn.screen) {
      turn.access.signal.throwIfAborted();
      if (turn.error || Date.now() > end) throw Error(turn.error || "Timed out waiting for the device screen.");
      await pauseDevice(100);
    }
    turn.access.signal.throwIfAborted();
    return turn.screen;
  }

  const tool: PreviewToolHandler = async (name, input, { signal, threadId, deviceIds = [], previewFullAccess, isForeground }) => {
    signal.throwIfAborted();
    if (revoked.has(signal)) throw Error("The user declined or took over. Stop device actions for this turn.");
    if (name !== "build_device" || !threadId || !input || typeof input !== "object") throw Error("Missing device request.");
    const args = input as Record<string, unknown>;
    if (args.action === "list") {
      const devices = await deviceTargets();
      signal.throwIfAborted();
      const selected = resolveDeviceIds(devices, deviceIds);
      return { devices, selected, ...(!devices.some(t => t.kind !== "phone" || selected.includes(t.id)) && { message: createDeviceMessage }) };
    }
    if (current && current.signal !== signal) throw Error("Another chat is controlling Devices.");
    if (args.action === "open" && !current) {
      if (args.target !== undefined && (typeof args.target !== "string" || !args.target)) throw Error("Invalid device ID.");
      const targets = await deviceTargets();
      const target = chooseDevice(targets, resolveDeviceIds(targets, deviceIds), args.target as string | undefined);
      signal.throwIfAborted();
      const turn: Turn = { target, owner: threadId, key: crypto.randomUUID(), signal, access: new AbortController(),
        mentions: deviceIds, approved: !previewFullAccess || target.kind === "phone" };
      try {
        await deviceRequest({ action: "acquire", key: turn.key, agent: previewAgent(threadId), name: target.name, target: target.id,
          full: !!previewFullAccess });
      } catch (error) {
        if (String(error).includes("declined")) revoked.add(signal);
        throw error;
      }
      current = turn;
      signal.addEventListener("abort", () => release(turn), { once: true });
      try {
        signal.throwIfAborted();
        show(turn, isForeground?.() !== false);
        await ready(turn, 95_000);
        return { ...target, running: true };
      } catch (error) { release(turn); throw error; }
    }
    const turn = current;
    if (!turn || turn.owner !== threadId) throw Error("Open a Build device first.");
    if ((!previewFullAccess && !turn.approved) || (deviceIds.length && deviceIds !== turn.mentions && !deviceIds.includes(turn.target.id))) {
      release(turn);
      throw Error("Access or the requested device changed. Open the selected device again.");
    }
    if (args.target !== undefined && args.target !== turn.target.id) throw Error("This turn already controls a different device.");
    const screen = await ready(turn, 5000);
    if (args.action === "open") return { ...turn.target, running: true };
    const result = args.action === "install" || args.action === "launch"
      ? await deviceRequest({ action: args.action, key: turn.key, platform: turn.target.platform,
          session: turn.token, workspace, path: args.path, appId: args.appId })
      : await deviceInput(screen, args, turn.access.signal);
    turn.access.signal.throwIfAborted();
    return result;
  };
  return { tool, takeOver() { if (current) release(current, true); } };
}
