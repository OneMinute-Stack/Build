import { encodeVoiceWav, MAX_RECORDING_SECONDS, SAMPLE_RATE } from "./pcm";

// Runs on the audio thread and hands every block over. A last, empty message
// confirms that nothing recorded before stop() is still on its way.
const processor = `registerProcessor("recorder", class extends AudioWorkletProcessor {
  constructor() { super(); this.port.onmessage = () => { this.ended = true; this.port.postMessage(null); }; }
  process([input]) { if (input[0]?.length && !this.ended) this.port.postMessage(input[0].slice()); return !this.ended; }
});`;

/** Records uncompressed speech with the part of MediaRecorder that Build uses.
 * On Linux, compressed recording depends on codecs that many systems lack. */
export class PlainRecorder {
  static async open(context: AudioContext, source: MediaStreamAudioSourceNode) {
    const module = URL.createObjectURL(new Blob([processor], { type: "text/javascript" }));
    try {
      await context.audioWorklet.addModule(module);
      return new PlainRecorder(context, source);
    } finally { URL.revokeObjectURL(module); }
  }

  readonly mimeType = "audio/wav";
  state: "inactive" | "recording" = "inactive";
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private blocks: Float32Array<ArrayBuffer>[] = [];
  private node: AudioWorkletNode;

  private constructor(context: AudioContext, private source: MediaStreamAudioSourceNode) {
    this.node = new AudioWorkletNode(context, "recorder", { numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit" });
    let samples = 0;
    this.node.port.onmessage = ({ data }: MessageEvent<Float32Array<ArrayBuffer> | null>) => {
      if (!data) return this.finish();
      samples += data.length;
      if (samples > (MAX_RECORDING_SECONDS + 1) * SAMPLE_RATE) return this.onerror?.();
      this.blocks.push(data);
    };
    this.node.onprocessorerror = () => this.onerror?.();
  }

  start() {
    this.state = "recording";
    this.source.connect(this.node);
  }

  stop() {
    this.state = "inactive";
    this.node.port.postMessage(null);
  }

  cancel() {
    this.state = "inactive";
    this.node.port.close();
    this.blocks = [];
  }

  private finish() {
    this.node.port.close();
    try {
      const length = this.blocks.reduce((total, block) => total + block.length, 0);
      if (length) {
        const audio = new AudioBuffer({ length, numberOfChannels: 1, sampleRate: SAMPLE_RATE });
        let offset = 0;
        for (const block of this.blocks) { audio.copyToChannel(block, 0, offset); offset += block.length; }
        this.ondataavailable?.({ data: new Blob([encodeVoiceWav(audio)], { type: this.mimeType }) });
      }
      this.onstop?.();
    } catch { this.onerror?.(); }
    this.blocks = [];
  }
}
