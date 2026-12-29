// Shows the iPhone's video on a canvas and sends touches back. The tool's stream is a series of
// messages: a 4-byte length, a 1-byte type, then an HEVC picture or a small JSON note.
export type IphoneAddress = { baseUrl: string; token: string };
export type IphoneView = { width: number; height: number };
export type IphoneButton = "home" | "lock" | "volume-up" | "volume-down";
type Config = { codec: string; description: string; display?: IphoneView & { rotation?: number } };
type Events = { onView: (view: IphoneView) => void; onNotice: (text: string) => void; onEnd: (error?: string) => void };

const picture = 0, change = 1, freshPicture = 2, newConfig = 3, turned = 4, presence = 5;

/** Splits the byte stream into messages, wherever the network cut it. */
export function messageReader(receive: (type: number, data: Uint8Array) => void) {
  let parts: Uint8Array[] = [], size = 0;
  return (chunk: Uint8Array) => {
    parts.push(chunk);
    size += chunk.length;
    // Large pictures arrive in many pieces, so join them only once the first length is complete.
    while (size >= 4) {
      if (parts[0].length < 4) parts = [join(parts, size)];
      const length = new DataView(parts[0].buffer, parts[0].byteOffset).getUint32(0);
      if (size < 4 + length) return;
      if (parts.length > 1) parts = [join(parts, size)];
      const [all] = parts;
      if (length) receive(all[4], all.slice(5, 4 + length));
      parts = [all.subarray(4 + length)];
      size -= 4 + length;
    }
  };
}

function join(parts: Uint8Array[], size: number) {
  const all = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    all.set(part, offset);
    offset += part.length;
  }
  return all;
}

/**
 * During fast motion the iPhone shrinks its picture into the top left corner and leaves the rest
 * flat gray. Returns how much of the frame is really used, as fractions of its width and height.
 */
export function usedArea({ data, width, height }: Pick<ImageData, "data" | "width" | "height">) {
  const gray = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return Math.abs(data[i] - 128) < 6 && Math.abs(data[i + 1] - 128) < 6 && Math.abs(data[i + 2] - 128) < 6;
  };
  const empty = (length: number, at: (i: number) => boolean) => {
    let count = 0;
    for (let i = 0; i < length; i += 2) count += Number(at(i));
    return count > length / 2 * .6;
  };
  let right = width, bottom = height;
  while (right && empty(height, y => gray(right - 1, y))) right--;
  while (bottom && empty(width, x => gray(x, bottom - 1))) bottom--;
  const used = { width: right / width, height: bottom / height };
  const shrunk = [used.width, used.height].every(part => part > .2 && part < .92);
  // One sample less, so no gray edge is stretched into view.
  return shrunk ? { width: (right - 1) / width, height: (bottom - 1) / height } : { width: 1, height: 1 };
}

const letters = Object.fromEntries([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((letter, i) => ["Key" + letter, 4 + i]));
const digits = Object.fromEntries([..."1234567890"].map((digit, i) => ["Digit" + digit, 30 + i]));
// USB keyboard codes, by position on the keyboard. The iPhone applies its own language.
const keys: Record<string, number> = {
  ...letters, ...digits, Enter: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44, Minus: 45, Equal: 46,
  BracketLeft: 47, BracketRight: 48, Backslash: 49, Semicolon: 51, Quote: 52, Backquote: 53, Comma: 54,
  Period: 55, Slash: 56, Delete: 76, ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82,
  ShiftLeft: 225, AltLeft: 226, ShiftRight: 229, AltRight: 230,
};

export class IphoneStream {
  private readonly closing = new AbortController();
  private decoder?: VideoDecoder;
  private config?: Config;
  private frame?: VideoFrame;
  private presented = false;
  private drawing = 0;
  private waiting = true;
  private time = 0;
  private readonly sample = new OffscreenCanvas(96, 208).getContext("2d", { willReadFrequently: true })!;
  private queue: { path: string; body: object; replaceable?: boolean }[] = [];
  private sending = false;
  private touching?: { x: number; y: number };
  private held = new Set<number>();

  private readonly address: IphoneAddress;
  private readonly canvas: HTMLCanvasElement;
  private readonly events: Events;

  constructor(address: IphoneAddress, canvas: HTMLCanvasElement, events: Events) {
    this.address = address;
    this.canvas = canvas;
    this.events = events;
    this.run().then(() => this.end(), error => this.end(error instanceof Error ? error.message : String(error)));
  }

  close() {
    this.closing.abort();
    cancelAnimationFrame(this.drawing);
    if (this.decoder?.state !== "closed") this.decoder?.close();
    this.frame?.close();
    this.frame = undefined;
  }

  private end(error?: string) {
    if (this.closing.signal.aborted) return;
    this.close();
    this.events.onEnd(error);
  }

  private request(path: string, body?: object) {
    return fetch(this.address.baseUrl + path, {
      method: body ? "POST" : "GET", signal: this.closing.signal, cache: "no-store",
      headers: { authorization: "Bearer " + this.address.token, ...(body && { "content-type": "application/json" }) },
      body: body && JSON.stringify(body),
    });
  }

  private async run() {
    // The phone can need a few seconds before its first picture.
    for (let attempt = 0; ; attempt++) {
      const response = await this.request("/codec");
      if (response.ok) {
        this.config = await response.json();
        break;
      }
      if (attempt === 15) throw new Error("The iPhone isn’t sending its screen. Unlock it and connect again.");
      await new Promise(resolve => setTimeout(resolve, 1000));
      this.closing.signal.throwIfAborted();
    }
    if (typeof VideoDecoder === "undefined" || !(await VideoDecoder.isConfigSupported(this.settings())).supported) {
      throw new Error("This computer can’t play the iPhone’s video format (HEVC).");
    }
    this.restart();
    const response = await this.request("/stream.bin");
    if (!response.ok || !response.body) throw new Error("The iPhone’s screen isn’t available. Connect again.");
    const read = messageReader((type, data) => this.receive(type, data));
    const reader = response.body.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) read(part.value);
  }

  private settings(): VideoDecoderConfig {
    const { codec, description } = this.config!;
    return { codec: codec.trim(), description: Uint8Array.from(atob(description), c => c.charCodeAt(0)), optimizeForLatency: true };
  }

  private restart() {
    if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
    this.decoder = new VideoDecoder({
      output: frame => {
        // Only the newest picture matters. Drawing with the display's refresh avoids torn images.
        this.frame?.close();
        this.frame = frame;
        cancelAnimationFrame(this.drawing);
        this.drawing = requestAnimationFrame(() => this.draw());
      },
      error: () => {
        this.waiting = true;
        this.request("/pli", {}).catch(() => {}); // Asks the phone for a complete picture.
      },
    });
    this.decoder.configure(this.settings());
    this.waiting = true;
  }

  private receive(type: number, data: Uint8Array) {
    if (type === picture || type === change || type === freshPicture) {
      const complete = type !== change;
      if (type === freshPicture || (complete && this.waiting && this.time)) this.restart();
      if (this.waiting && !complete) return;
      this.waiting = false;
      try {
        this.decoder!.decode(new EncodedVideoChunk({ type: complete ? "key" : "delta", timestamp: this.time += 16_667, data }));
      } catch {
        this.waiting = true;
      }
      return;
    }
    const note = JSON.parse(new TextDecoder().decode(data));
    if (type === newConfig) {
      this.config = note;
      this.restart();
    } else if (type === turned && this.config?.display) {
      this.config.display.rotation = note.rotation;
      this.draw();
    } else if (type === presence) {
      this.events.onNotice(note.online || note.disconnected ? "" : "Waiting for the iPhone…");
    }
  }

  private draw() {
    const { frame, canvas, sample } = this;
    if (!frame) return;
    const { displayWidth, displayHeight } = frame;
    const display = this.config?.display;
    // The video is padded to a multiple of 16 pixels. Only the display's own area belongs on screen.
    const scale = display ? Math.min(1, displayWidth / display.width) : 1;
    const width = Math.min(displayWidth, Math.round((display?.width ?? displayWidth) * scale));
    const height = Math.min(displayHeight, Math.round((display?.height ?? displayHeight) * scale));
    sample.drawImage(frame, 0, 0, sample.canvas.width, sample.canvas.height);
    const used = usedArea(sample.getImageData(0, 0, sample.canvas.width, sample.canvas.height));
    const shrunk = used.width < 1;
    const upright = !display || (displayWidth > displayHeight) === (display.width > display.height);
    const turn = upright ? display?.rotation ?? 0 : 0;
    const sideways = turn % 180 !== 0;
    const view = sideways ? { width: height, height: width } : { width, height };
    if (!this.presented || canvas.width !== view.width || canvas.height !== view.height) {
      this.presented = true;
      Object.assign(canvas, view);
      this.events.onView(view);
    }
    const context = canvas.getContext("2d")!;
    context.save();
    context.translate(view.width / 2, view.height / 2);
    context.rotate(turn * Math.PI / 180);
    context.drawImage(frame, 0, 0, shrunk ? used.width * displayWidth : width, shrunk ? used.height * displayHeight : height,
      -width / 2, -height / 2, width, height);
    context.restore();
  }

  private send(path: string, body: object, replaceable = false) {
    // Keep the order, but skip finger positions that are already outdated.
    if (replaceable && this.queue[this.queue.length - 1]?.replaceable) this.queue.pop();
    this.queue.push({ path, body, replaceable });
    if (this.sending) return;
    this.sending = true;
    void (async () => {
      try {
        for (let next = this.queue.shift(); next; next = this.queue.shift()) await this.request(next.path, next.body);
      } catch {
        this.queue = []; // The stream itself reports a lost phone.
      } finally {
        this.sending = false;
      }
    })();
  }

  /** `x` and `y` are fractions of the picture as shown, from its top left corner. */
  touch(phase: "down" | "move" | "up", x: number, y: number) {
    if (phase !== "down" && !this.touching) return;
    const turn = ((this.config?.display?.rotation ?? 0) + 360) % 360;
    const rotated = turn && this.frame && this.config?.display &&
      (this.frame.displayWidth > this.frame.displayHeight) === (this.config.display.width > this.config.display.height);
    const [u, v] = !rotated ? [x, y] : turn === 90 ? [y, 1 - x] : turn === 180 ? [1 - x, 1 - y] : [1 - y, x];
    const position = (value: number) => Math.round(Math.max(0, Math.min(1, value)) * 65535);
    const point = { x: position(u), y: position(v) };
    const moved = this.touching && (this.touching.x !== point.x || this.touching.y !== point.y);
    if (phase === "move" && !moved) return;
    this.touching = phase === "up" ? undefined : point;
    this.send("/touch", { type: phase === "up" ? "release" : "contact", ...point }, phase === "move");
  }

  /** Returns false for keys that belong to Build, such as its shortcuts. */
  key(event: { code: string; metaKey: boolean; ctrlKey: boolean }, down: boolean) {
    const key = keys[event.code];
    if (!key || (down && (event.metaKey || event.ctrlKey))) return false;
    if (down ? this.held.has(key) : !this.held.has(key)) return true;
    if (down) this.held.add(key);
    else this.held.delete(key);
    this.send("/key", { usages: [...this.held] });
    return true;
  }

  releaseKeys() {
    if (!this.held.size) return;
    this.held.clear();
    this.send("/key", { usages: [] });
  }

  // A slow connection can still have agent keystrokes queued at takeover.
  cancelInput() {
    const keys = this.queue.some(item => item.path === "/key");
    this.queue = this.queue.filter(item => item.path === "/touch" && "type" in item.body && item.body.type === "release");
    if (keys || this.held.size) {
      this.held.clear();
      this.send("/key", { usages: [] });
    }
  }

  press(name: IphoneButton) { this.send("/button", { name, state: "press" }); }
  rotate(direction: "left" | "right") { this.send("/rotate", { direction }); }
}
