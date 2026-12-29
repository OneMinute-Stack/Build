import type { useDeviceAgent } from "../../hooks/useDeviceAgent";
import { previewAgent } from "../../services/browserPreview";
import { accentPresets, readableAccent } from "../../services/settings/accent";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Camera, Hand, House, Image, Maximize, Minus, Plus, Rotate3D, RotateCcw, Square } from "lucide-react";
import { DeviceClientProvider, DeviceScreen } from "@expo/hub-client";
import { useVirtualDevice, useWatching, type VirtualDevice } from "../../hooks/useVirtualDevice";
import { usePhone, type PhoneConnections } from "../../hooks/usePhone";
import VirtualDeviceSetup, { DeleteVirtualDeviceDialog } from "./VirtualDeviceSetup";
import IphoneScreen from "./IphoneScreen";
import PhoneSetup, { PhoneChoice, RemovePhoneDialog } from "./PhoneSetup";
import { useDevicePreview } from "../../hooks/useDevicePreview";
import type { Phone, Platform } from "../../services/phoneEngine";
import { androidPhone, defaultBackground, iphone, newPhone, pixel, plainMessage, simulator, virtualDevices } from "../../services/devices";
import DeviceSidebar, { DeviceOptions } from "./DeviceSidebar";
import BackgroundSettings, { Backdrop } from "./DeviceBackground";
import "./DevicesWorkspace.css";

function RotateIcon({ right = false }: { right?: boolean }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={right ? "M21 9a9 9 0 1 0-1 9 M21 3v6h-6" : "M3 9a9 9 0 1 1 1 9 M3 3v6h6"} />
    <path d="M9 8h6v9H9z" />
  </svg>;
}

type Agent = ReturnType<typeof useDeviceAgent>;

export default function DevicesWorkspace({ sidebar, agent, light }: { sidebar: HTMLElement | null; agent: Agent; light: boolean }) {
  const target = agent.control?.target;
  const [chosen, choose] = useState(virtualDevices[0]);
  const selected = !target ? chosen : target.kind === "phone" ? (target.platform === "ios" ? iphone : androidPhone)
    : target.platform === "ios" ? simulator : pixel;
  useEffect(() => { if (target) choose(selected); }, [selected, target]);
  function select(index: number) {
    agent.takeOver();
    choose(index);
  }
  const watching = useWatching() || !!target;
  const android = useVirtualDevice("android", selected === pixel, watching, selected === pixel ? target?.model : undefined);
  const ios = useVirtualDevice("ios", selected === simulator, watching, selected === simulator ? target?.model : undefined);
  const engine = selected === simulator ? ios : android;
  const phones = { ios: usePhone("ios", selected === iphone, watching), android: usePhone("android", selected === androidPhone, watching) };
  const session = !watching ? null : virtualDevices.includes(selected) ? engine.session : selected === androidPhone ? phones.android.session : null;
  return <DeviceClientProvider platform={session ? engine.platform : null} options={{ ...session, streamMode: "h264" }}>
    <DeviceWorkspaceBody agent={agent} light={light} sidebar={sidebar} selected={selected} select={select} engines={{ ios, android }} phones={phones} watching={watching} />
  </DeviceClientProvider>;
}

function DeviceWorkspaceBody({ sidebar, selected, select, engines, phones, watching, agent, light }: {
  agent: Agent; light: boolean;
  sidebar: HTMLElement | null; selected: number; select: (index: number) => void;
  engines: Record<Platform, VirtualDevice>; phones: PhoneConnections; watching: boolean;
}) {
  const engine = selected === simulator ? engines.ios : engines.android;
  const { control, takeOver } = agent;
  const preview = useDevicePreview(selected, engine, phones, control);
  const { model, device, running, settingsOpen, setShowSettings, angle, display, landscape, phone, press } = preview;
  const own = !!phone;
  const ios = selected === iphone;
  const choosing = selected === newPhone;
  const adding = choosing || own && !phone.phone;
  const simulated = selected === simulator;
  const virtual = virtualDevices.includes(selected);
  const { client } = display;
  const graphics = virtual ? engine.session?.graphics : null;
  const status = phone ? (running ? (phone.session?.wireless ? "Connected over Wi-Fi" : "Connected by cable") :
    phone.progress ? "Connecting" : "Not connected") :
    running ? "Running" : engine.result?.state === "ready" ? "Stopped" :
    engine.progress ? (engine.lastAction === "delete" ? "Deleting" : "Preparing") : engine.error ? "Unavailable" : "Setup";
  const streamMessage = !ios && (client.error || client.inputError || (!client.framePresented ? "Opening the screen…" : ""));
  const { verify } = phones.android;
  const broken = selected === androidPhone && running && !!client.error;
  useEffect(() => {
    if (!broken) return;
    void verify();
    const timer = setInterval(verify, 1000);
    return () => clearInterval(timer);
  }, [broken, verify]);
  const [background, setBackground] = useState(defaultBackground);
  const [flash, setFlash] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [removing, setRemoving] = useState<{ platform: Platform; phone: Phone } | null>(null);
  const backgroundButton = useRef<HTMLButtonElement>(null);
  const toggleSettings = () => setShowSettings(!settingsOpen);

  return <section className="devices-workspace" aria-label="Devices" data-controlled={!!control}
    style={control ? { "--device-agent": readableAccent(accentPresets.Blue, light) } as React.CSSProperties : undefined}>
    {sidebar && createPortal(<DeviceSidebar selected={selected} running={running} onSelect={select} phones={phones} engines={engines}
      onRemove={(platform, phone) => { takeOver(); setRemoving({ platform, phone }); }} />, sidebar)}
    <header className="device-controls" data-adding={adding}>
      <h2 key={device.model}>{control?.target.name ?? device.model}</h2>
      {control && <>
        <span className="device-agent-status" role="status">{previewAgent(control.owner)} is controlling this device</span>
        <button type="button" className="device-take-over" onClick={takeOver} title="End agent access and keep the device open"><Hand size={15} />Take over</button>
      </>}
      {!control && <>
      {!adding && <span role="status"><span className="device-dot" data-stopped={!running} />{status}</span>}
      {running && !own && <button title="Restart" aria-label="Restart" onClick={preview.restart}>
        <RotateCcw size={17} /><span>Restart</span>
      </button>}
      {running && <button title={own ? "Disconnect" : "Stop"} aria-label={own ? "Disconnect" : "Stop"} onClick={preview.stop}>
        <Square size={15} className="device-stop" /><span>{own ? "Disconnect" : "Stop"}</span>
      </button>}
      <DeviceOptions label="Device options">
        {running && <button onClick={preview.fit}>Fit to view</button>}
        {own && running && <>
          <button onClick={() => press("lock")}>Lock or wake</button>
          {ios && <>
            <button onClick={() => press("volume-up")}>Volume up</button>
            <button onClick={() => press("volume-down")}>Volume down</button>
          </>}
          <div role="separator" />
        </>}
        <button onClick={toggleSettings}>{settingsOpen ? "Hide" : "Show"} background settings</button>
        {graphics && <>
          <div role="separator" />
          <p title={graphics.software ? "The GPU could not run Android, so scrolling and animations are slower" : "Android draws with your GPU"}>
            Graphics<span>{graphics.software ? `CPU (${graphics.name})` : graphics.name}</span>
          </p>
        </>}
        {simulated && running && <>
          <div role="separator" />
          <p title="iOS Simulator uses Metal when available">Graphics<span>Automatic</span></p>
        </>}
        {virtual && engine.canDelete && <>
          <div role="separator" />
          <button className="device-delete" onClick={() => setConfirmDelete(true)}>Delete {simulated ? "simulator" : "emulator"}…</button>
        </>}
        {phone?.phone && <>
          <div role="separator" />
          <button className="device-delete" onClick={() => setRemoving({ platform: phone.platform, phone: phone.phone! })}>Remove phone…</button>
        </>}
      </DeviceOptions>
      </>}
    </header>
    {confirmDelete && <DeleteVirtualDeviceDialog ios={simulated} name={device.model} onClose={() => setConfirmDelete(false)} onConfirm={() => {
      setConfirmDelete(false);
      preview.fit();
      void engine.run("delete");
    }} />}
    {removing && <RemovePhoneDialog engine={phones[removing.platform]} phone={removing.phone} onClose={removed => {
      setRemoving(null);
      // Nothing is left to show if this phone was open, or if one was being added.
      if (removed && phone?.platform === removing.platform && (!phone.phone || phone.phone.id === removing.phone.id)) select(newPhone);
    }} />}
    <div className="device-stage" data-settings={settingsOpen} data-landscape={landscape} data-iphone={ios || simulated}>
      <Backdrop {...background} />
      {virtual && !running && <VirtualDeviceSetup key={engine.platform} engine={engine} onPlatform={platform => {
        engines[platform].select("");
        select(platform === "ios" ? simulator : pixel);
      }} />}
      {phone && !running && <PhoneSetup engine={phone} onBack={() => {
        phone.cancel();
        select(newPhone);
      }} />}
      {choosing && <PhoneChoice onChoose={platform => {
        select(platform === "ios" ? iphone : androidPhone);
        void phones[platform].add();
      }} />}
      {running && <div className="device-view" inert={!!control} tabIndex={0} role="group" aria-label={device.model + " 3D preview"}
        title="Drag to rotate · Shift-drag to move · Double-click to reset"
        {...model.events} onDoubleClick={preview.fit} onContextMenu={event => event.preventDefault()}>
        <div className="device-phone" style={{ ...model.offset, aspectRatio: 334 * preview.widthScale / 650,
          transform: `rotate(${angle}deg) scale(${preview.zoom / 75})` }}>
          <div ref={model.host} className="device-render" hidden={!model.ready} />
          {!model.ready && <div className="device-model" style={{ transform: model.fallbackTransform }}>
            <img src={device.frame} alt={device.model} draggable={false} />
          </div>}
          <div className="android-screen" style={display.style} hidden={display.hidden} inert={model.orbit}
            title={(own ? "Control your phone" : simulated ? "Control iOS" : "Control Android") + " · Shift-drag to move"} onDoubleClick={event => event.stopPropagation()}>
            <div className="android-display" style={{ transform: `translate(-50%, -50%) rotate(${-angle}deg)` }}>
              {!ios ? <DeviceScreen client={client} /> : phone?.session && watching &&
                <IphoneScreen session={phone.session} controls={preview.phoneControls} onView={preview.setPhoneView} onEnd={phone.ended} />}
            </div>
          </div>
          {flash > 0 && <div className="device-flash" key={flash} onAnimationEnd={() => setFlash(0)} />}
        </div>
        {streamMessage && <div className="device-notice" role="status">{plainMessage(streamMessage)}</div>}
      </div>}
      {running && <div className="device-bar" inert={!!control} role="group" aria-label="Device toolbar">
        <button title="Zoom out" aria-label="Zoom out" disabled={!preview.zoomOut} onClick={preview.zoomOut}><Minus /></button>
        <span>{preview.zoom}%</span>
        <button title="Zoom in" aria-label="Zoom in" disabled={!preview.zoomIn} onClick={preview.zoomIn}><Plus /></button>
        <button title="Fit to view" aria-label="Fit to view" onClick={preview.fit}><Maximize /></button>
        <button aria-label="Rotate device in 3D" aria-pressed={model.orbit}
          title={model.orbit ? "Return to touch controls" : "Drag the screen to rotate in 3D"}
          onClick={() => model.setOrbit(!model.orbit)}><Rotate3D /></button>
        {(own || simulated) && <button title="Home" aria-label="Home" onClick={() => press("home")}><House /></button>}
        <i />
        <button title="Rotate left" aria-label="Rotate left" disabled={preview.rotating} onClick={() => preview.rotate(-90)}><RotateIcon /></button>
        <button title="Rotate right" aria-label="Rotate right" disabled={preview.rotating} onClick={() => preview.rotate(90)}><RotateIcon right /></button>
        <i />
        <button title="Take screenshot" aria-label="Take screenshot" disabled={!running || preview.capturing} onClick={() => {
          setFlash(value => value + 1);
          void preview.snapshot();
        }}><Camera /></button>
        <button ref={backgroundButton} title="Background settings" aria-label="Background settings" aria-expanded={settingsOpen} onClick={toggleSettings}><Image /></button>
      </div>}
      {settingsOpen && <BackgroundSettings value={background} onChange={setBackground} onClose={() => {
        setShowSettings(false);
        backgroundButton.current?.focus();
      }} />}
      {preview.message && !(running && streamMessage) && <div className="device-notice" role="status">{preview.message}</div>}
    </div>
  </section>;
}
