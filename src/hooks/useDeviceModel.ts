import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { createDeviceModel } from "../services/deviceModel";

const origin = { x: 0, y: 0, yaw: 0, pitch: 0 };
const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));

export function useDeviceModel(selected: number, angle: number, visible: boolean, widthScale: number) {
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<ReturnType<typeof createDeviceModel> | null>(null);
  const [loaded, setLoaded] = useState<number>();
  const [pose, setPose] = useState(origin);
  const [orbit, setOrbit] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number; pan: boolean } | null>(null);

  function reset() {
    setPose(origin);
    setOrbit(false);
  }

  useEffect(() => {
    reset();
    setLoaded(undefined);
    if (!visible || !host.current) return;
    try { renderer.current = createDeviceModel(host.current, selected); }
    catch { return; } // Keep the SVG preview usable on machines without WebGL.
    setLoaded(selected);
    return () => {
      renderer.current?.dispose();
      renderer.current = null;
      drag.current = null;
    };
  }, [selected, visible]);
  useLayoutEffect(() => {
    if (loaded === selected) renderer.current?.orient(pose.pitch, pose.yaw, widthScale);
  }, [loaded, selected, pose.pitch, pose.yaw, widthScale]);
  function move(area: HTMLDivElement, dx: number, dy: number, pan: boolean) {
    if (pan) {
      const x = dx / area.clientWidth, y = dy / area.clientHeight;
      setPose(old => ({ ...old, x: clamp(old.x + x, .43), y: clamp(old.y + y, .43) }));
    } else {
      // Convert screen motion into the phone's axes after a toolbar rotation.
      const a = angle * Math.PI / 180;
      const yaw = (dx * Math.cos(a) + dy * Math.sin(a)) * .012;
      const pitch = (dy * Math.cos(a) - dx * Math.sin(a)) * .012;
      setPose(old => ({ ...old, yaw: old.yaw + yaw, pitch: old.pitch + pitch }));
    }
  }
  function onPointerDownCapture(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || drag.current) return;
    // Leave regular touches, swipes and Alt-pinch on the live display to the device.
    if ((event.target as Element).closest(".android-screen") && !orbit &&
        event.button === 0 && (!event.shiftKey || event.altKey)) return;
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, pan: event.shiftKey || event.button !== 0 };
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.id !== event.pointerId) return;
    move(event.currentTarget, event.clientX - active.x, event.clientY - active.y, active.pan);
    active.x = event.clientX;
    active.y = event.clientY;
  }
  function release(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id === event.pointerId) drag.current = null;
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) return;
    const dx = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
    const dy = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
    if (!dx && !dy) return;
    event.preventDefault();
    move(event.currentTarget, dx * 16, dy * 16, event.shiftKey);
  }
  const ready = loaded === selected;
  return {
    host, ready, reset, orbit, setOrbit, pitch: pose.pitch, yaw: pose.yaw,
    offset: { left: pose.x * 100 + "%", top: pose.y * 100 + "%" },
    fallbackTransform: `rotateX(${-pose.pitch}rad) rotateY(${pose.yaw}rad)`,
    events: { onPointerDownCapture, onPointerMove, onPointerUp: release, onPointerCancel: release, onLostPointerCapture: release, onKeyDown },
  };
}
