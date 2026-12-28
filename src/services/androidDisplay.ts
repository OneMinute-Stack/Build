import type { DeviceScreenClient } from "@expo/hub-client";

type Point = { x: number; y: number };
const clamp = (value: number) => Math.max(0, Math.min(1, value));

// Project the front glass of deviceModel's orthographic frame into CSS coordinates.
// Its screen is 628 units tall, 19.6 units in front of the phone's center, with Y up.
export function androidDisplay(client: DeviceScreenClient, pitch: number, yaw: number, ratio: number, landscape: boolean, hasDepth = true) {
  const a = Math.cos(yaw), b = -Math.sin(pitch) * Math.sin(yaw), d = Math.cos(pitch);
  const depth = hasDepth ? 19.6 / 628 : 0;
  const x = depth * Math.sin(yaw) / ratio;
  const y = depth * Math.sin(pitch) * a;
  const style = {
    aspectRatio: ratio,
    transform: `translate(${(x - .5) * 100}%, ${(y - .5) * 100}%) matrix(${a}, ${b}, 0, ${d}, 0, 0)`,
  };
  const hidden = a * d <= 0.0001;
  if (hidden || (b === 0 && a > 0)) return { style, hidden, client };

  // Expo normalizes input to the display's axis-aligned bounding box. Undo the
  // projected shear (and a possible half turn) before sending it to the emulator.
  function delta(x: number, y: number) {
    const u = (landscape ? y : x) * Math.sign(a);
    const v = ((landscape ? -x : y) * (Math.abs(b) * ratio + Math.abs(d)) - b * ratio * u) / d;
    return landscape ? { x: -v, y: u } : { x: u, y: v };
  }
  function point(p: Point) {
    const local = delta(p.x - .5, p.y - .5);
    return { x: clamp(local.x + .5), y: clamp(local.y + .5) };
  }
  const { sendTouch, sendMultiTouch, sendScroll } = client;
  const projected: DeviceScreenClient = {
    ...client,
    sendTouch: sample => sendTouch({ ...sample, ...point(sample) }),
    sendMultiTouch: sendMultiTouch && (sample => sendMultiTouch({ ...sample, a: point(sample.a), b: point(sample.b) })),
    sendScroll: sendScroll && (sample => {
      const { x: dx, y: dy } = delta(sample.dx, sample.dy);
      sendScroll({ ...sample, ...point(sample), dx, dy });
    }),
  };
  return { style, hidden, client: projected };
}
