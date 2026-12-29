import type { DeviceControl } from "../services/deviceAgent";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { DEVICE_ORIENTATIONS, displayScreen, useDeviceClientSelector, useDeviceScreenClient } from "@expo/hub-client";
import { androidDisplay } from "../services/androidDisplay";
import { androidPhone, captureDevice, saveDeviceScreen, devices, iphone, plainMessage, virtualDevices, zoomLevels } from "../services/devices";
import type { IphoneButton, IphoneView } from "../services/iphoneStream";
import type { IphoneControls } from "../components/devices/IphoneScreen";
import type { VirtualDevice } from "./useVirtualDevice";
import type { PhoneConnections } from "./usePhone";
import { useDeviceModel } from "./useDeviceModel";
import { useAutoDismiss } from "./useAutoDismiss";

const defaultZoom = zoomLevels.indexOf(68);

export function useDevicePreview(selected: number, engine: VirtualDevice, phones: PhoneConnections, control: DeviceControl | null) {
  const [showSettings, setShowSettings] = useState(false);
  const [zoom, setZoom] = useState(defaultZoom);
  const [capturing, setCapturing] = useState(false);
  const [message, setMessage] = useState("");
  const ios = selected === iphone;
  const phone = ios ? phones.ios : selected === androidPhone ? phones.android : null; // The user's own phone.
  const running = phone ? !!phone.session : virtualDevices.includes(selected) && !!engine.session;
  const phoneControls = useRef<IphoneControls | null>(null);
  const [phoneView, setPhoneView] = useState<IphoneView>({ width: 1206, height: 2622 });
  const [phoneReady, setPhoneReady] = useState(false);
  const [phoneTurn, setPhoneTurn] = useState(90);
  const client = useDeviceScreenClient();
  const screen = ios ? phoneView : displayScreen(client.screen);
  const ratio = screen ? Math.min(screen.width, screen.height) / Math.max(screen.width, screen.height) : 1280 / 2856;
  const screenshot = useDeviceClientSelector(client => client.screenshot);
  const orientation = useDeviceClientSelector(client => client.orientation);
  const landscape = !!screen && screen.width > screen.height;
  const angle = landscape ? (ios ? phoneTurn : orientation === "landscape_right" ? -90 : 90) :
    !ios && orientation === "portrait_upside_down" ? 180 : 0;
  const widthScale = ratio * 628 / 296;
  const model = useDeviceModel(selected, angle, running, widthScale);
  const display = useMemo(() => androidDisplay(client, model.pitch, model.yaw, ratio, landscape, model.ready),
    [client, model.pitch, model.yaw, ratio, landscape, model.ready]);
  const pressButton = useDeviceClientSelector(client => client.pressButton);
  const setOrientation = useDeviceClientSelector(client => client.setOrientation);
  useLayoutEffect(() => { setPhoneReady(false); }, [phone?.session?.token]);
  useLayoutEffect(() => {
    if (!control) return;
    const { target } = control;
    const session = phone ? phone.session : engine.session;
    const matching = phone ? phone.session?.previewId === target.model : engine.session?.model === target.model;
    const own = ios ? phoneControls.current : null;
    control.error = phone ? phone.error || (!phone.progress && phone.state && !matching ? "The selected phone disconnected." : undefined)
      : engine.lastAction === "preview" && !engine.progress
        ? engine.error || (engine.result?.state === "setup" ? "Finish device setup in Devices before testing." : undefined)
        : undefined;
    if (!matching || !session || (ios ? !own || !phoneReady : !client.framePresented || client.status !== "streaming")) return;
    if (control.token && control.token !== session.token) {
      control.error = "The device session changed. Stop testing.";
      return;
    }
    control.token = session.token;
    control.screen = {
      client, iphone: own ?? undefined, android: target.platform === "android", screenshot,
      home: () => own ? own.stream.press("home") : pressButton("home"),
    };
    return () => { control.screen = undefined; };
  });
  const rotating = useDeviceClientSelector(client => client.orientationPending || !!client.orientationUnavailable);
  const orientationError = useDeviceClientSelector(client => client.orientationError);
  useAutoDismiss(message, setMessage, 3000);
  const name = phone?.phone?.name ?? (virtualDevices.includes(selected) && engine.model?.name);
  const device = name ? { ...devices[selected], model: name } : devices[selected];
  function restart() {
    void engine.run("restart");
  }
  function stop() {
    if (phone) void phone.disconnect();
    else void engine.run("stop");
  }
  function fit() {
    model.reset();
    setZoom(defaultZoom);
  }
  function rotate(degrees: number) {
    if (ios) {
      setPhoneTurn(degrees);
      return phoneControls.current?.stream.rotate(degrees < 0 ? "left" : "right");
    }
    const index = DEVICE_ORIENTATIONS.indexOf(orientation ?? "portrait");
    setOrientation(DEVICE_ORIENTATIONS[(index + degrees / 90 + 4) % 4]);
  }
  function press(button: IphoneButton) {
    if (ios) phoneControls.current?.stream.press(button);
    else if (button === "home" || button === "lock") pressButton(button === "lock" ? "power" : button);
  }
  async function snapshot() {
    if (capturing || !running) return;
    setCapturing(true);
    setMessage("");
    try {
      if (ios) {
        if (!phoneControls.current) throw new Error("The iPhone’s screen isn’t open yet.");
        await saveDeviceScreen(device.model, phoneControls.current.canvas);
      } else {
        const image = await screenshot();
        if (!image) throw new Error("Your device could not take a screenshot.");
        await captureDevice(device.model, image.blob);
      }
      setMessage("Screenshot saved to Downloads");
    } catch (error) {
      setMessage(String(error));
    } finally {
      setCapturing(false);
    }
  }
  return {
    model, settingsOpen: showSettings, setShowSettings,
    device, phone, press, phoneControls, setPhoneView: (view: IphoneView) => { setPhoneView(view); setPhoneReady(true); }, selected, running, stop, restart,
    angle, landscape, widthScale, display, rotate, rotating: !ios && rotating, fit,
    zoom: zoomLevels[zoom], zoomOut: zoom > 0 ? () => setZoom(zoom - 1) : undefined,
    zoomIn: zoom < zoomLevels.length - 1 ? () => setZoom(zoom + 1) : undefined,
    capturing, snapshot, message: plainMessage(message || (!ios && orientationError) || ""),
  };
}
