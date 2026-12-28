import { useEffect, useRef, useState, type KeyboardEvent, type MutableRefObject, type PointerEvent } from "react";
import type { PhoneSession } from "../../services/phoneEngine";
import { IphoneStream, type IphoneView } from "../../services/iphoneStream";

export type IphoneControls = { stream: IphoneStream; canvas: HTMLCanvasElement };

export default function IphoneScreen({ session, controls, onView, onEnd }: {
  session: PhoneSession; controls: MutableRefObject<IphoneControls | null>;
  onView: (view: IphoneView) => void; onEnd: (error?: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [notice, setNotice] = useState("Opening the screen…");
  const events = useRef({ onView, onEnd });
  events.current = { onView, onEnd };
  useEffect(() => {
    const stream = new IphoneStream(session, canvas.current!, {
      onView: view => { setNotice(""); events.current.onView(view); },
      onNotice: setNotice,
      onEnd: error => events.current.onEnd(error),
    });
    controls.current = { stream, canvas: canvas.current! };
    return () => {
      controls.current = null;
      stream.close();
    };
  }, [session, controls]);

  function touch(phase: "down" | "move" | "up", event: PointerEvent<HTMLCanvasElement>) {
    const { offsetX, offsetY } = event.nativeEvent;
    const { offsetWidth, offsetHeight } = event.currentTarget;
    controls.current?.stream.touch(phase, offsetX / offsetWidth, offsetY / offsetHeight);
  }
  function key(event: KeyboardEvent, down: boolean) {
    if (!controls.current?.stream.key(event, down)) return;
    event.preventDefault();
    event.stopPropagation();
  }
  return <>
    <canvas ref={canvas} tabIndex={0} aria-label={session.name + " screen"}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        touch("down", event);
      }}
      onPointerMove={event => touch("move", event)} onPointerUp={event => touch("up", event)}
      onPointerCancel={event => touch("up", event)} onLostPointerCapture={event => touch("up", event)}
      onKeyDown={event => key(event, true)} onKeyUp={event => key(event, false)}
      onBlur={() => controls.current?.stream.releaseKeys()} />
    {notice && <p className="iphone-notice" role="status">{notice}</p>}
  </>;
}
