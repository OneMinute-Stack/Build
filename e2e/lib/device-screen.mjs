// Substitute a test frame and record the wire input. The real device client,
// screen component, native permission prompt and agent transport are exercised.
export function scriptedScreen() {
  const frame = document.createElement('canvas');
  frame.width = 320;
  frame.height = 640;
  const paint = frame.getContext('2d');
  paint.fillStyle = 'navy';
  paint.fillRect(0, 0, 320, 640);
  paint.fillStyle = 'white';
  paint.fillText('Test project', 40, 80);
  const host = '127.0.0.1:1/vendor/serve-emu';
  const fetch = window.fetch;
  window.fetch = async (input, options) => {
    const url = String(input.url ?? input);
    if (!url.includes(host)) return fetch(input, options);
    if (url.includes('/screenshot')) return new Response(await new Promise(resolve => frame.toBlob(resolve)));
    return new Response(JSON.stringify(url.includes('/devices') ? { devices: [{ serial: 'test-serial' }], defaultSerial: 'test-serial' } : {}));
  };
  window.deviceInputs = [];
  const Original = window.WebSocket;
  window.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    constructor(url, protocols) {
      if (!String(url).includes(host)) return new Original(url, protocols);
      queueMicrotask(() => {
        this.onopen?.();
        this.onmessage?.({ data: new Uint8Array([0, 0, 1, 103, 66, 0, 30, 0, 0, 1, 101]).buffer });
      });
    }
    send(payload) { window.deviceInputs.push(JSON.parse(payload)); }
    close() { this.readyState = 3; }
  };
  window.EncodedVideoChunk = class {};
  window.VideoDecoder = class {
    constructor({ output }) { this.output = output; }
    configure() { this.state = 'configured'; }
    decode() { this.output(Object.assign(frame, { displayWidth: frame.width, displayHeight: frame.height, close() {} })); }
    close() { this.state = 'closed'; }
  };
  return true;
}
