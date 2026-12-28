import { ArrowLeft, ChevronRight, Download, LoaderCircle, Smartphone } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { PhoneConnection } from "../../hooks/usePhone";
import { useModalDialog } from "../../hooks/useModalDialog";
import { phonePlatforms, type Pairing, type Phone, type Platform } from "../../services/phoneEngine";
import { AndroidLicense } from "./VirtualDeviceSetup";
import { PhoneIcon } from "./DeviceSidebar";

const systems = {
  ios: { label: "iOS", detail: "iPhone", phone: "iPhone" },
  android: { label: "Android", detail: "Pixel, Galaxy and other phones", phone: "Android phone" },
};

export function RemovePhoneDialog({ engine, phone, onClose }: {
  engine: PhoneConnection; phone: Phone; onClose: (removed?: boolean) => void;
}) {
  const dialog = useModalDialog();
  const [state, setState] = useState<"asking" | "removing" | "failed">("asking");
  async function remove() {
    setState("removing");
    if (await engine.forget(phone.id)) onClose(true);
    else setState("failed");
  }
  return <dialog ref={dialog} className="unsaved-dialog" aria-labelledby="remove-phone-title"
    aria-describedby="remove-phone-description" onCancel={() => onClose()}>
    <h2 id="remove-phone-title">Remove {phone.name}?</h2>
    <p id="remove-phone-description">Build will disconnect and forget this phone. Nothing on the phone is deleted, and you can
      connect it again later.{engine.platform === "android" &&
        " The phone still trusts this computer until you remove it there, in Developer options."}</p>
    {state === "failed" && <p role="alert">{phone.name} wasn’t removed. Try again.</p>}
    <div className="unsaved-actions">
      <button onClick={() => onClose()}>Cancel</button>
      <button className="device-delete" disabled={state === "removing"} onClick={() => void remove()}>
        {state === "removing" ? "Removing…" : "Remove phone"}
      </button>
    </div>
  </dialog>;
}

export function PhoneChoice({ onChoose }: { onChoose: (platform: Platform) => void }) {
  return <div className="android-setup phone-setup">
    <section className="device-setup" aria-label="Connect a device">
      <h3>Connect a device</h3>
      {phonePlatforms.length > 1 && <p>Which phone do you want to connect?</p>}
      {phonePlatforms.map(platform => <button className="phone-choice" key={platform} onClick={() => onChoose(platform)}>
        <PhoneIcon android={platform === "android"} />
        <span>{systems[platform].label}<small>{systems[platform].detail}</small></span>
        <ChevronRight size={16} />
      </button>)}
    </section>
  </div>;
}

function QrCode({ rows }: { rows: string[] }) {
  const size = rows.length + 8; // Scanners need an empty edge of four modules.
  const path = rows.flatMap((row, y) => [...row.matchAll(/1+/g)].map(({ index, 0: run }) => `M${index + 4} ${y + 4}h${run.length}v1h-${run.length}z`));
  return <svg className="phone-qr" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label="QR code to pair your phone">
    <path d={`M0 0h${size}v${size}H0z`} fill="#fff" /><path d={path.join("")} fill="#000" />
  </svg>;
}

function IosSteps({ host, cable }: { host?: string; cable?: boolean }) {
  if (cable) return <p>Connect your iPhone with a cable, unlock it and tap Trust if asked.</p>;
  return <>
    <ol>
      <li>Join the same Wi-Fi as this computer.</li>
      <li>On your iPhone, open <b>Settings › Developer › Paired Computers</b>.</li>
      <li>Tap <b>{host ?? "this computer’s name"}</b>, then pair.</li>
    </ol>
    <p>Prefer a cable? Plug your iPhone in, unlock it and tap Trust.</p>
    <details>
      <summary>No Developer menu?</summary>
      <p>Your iPhone needs iOS 27 or later. Turn on Developer Mode in <b>Settings › Privacy &amp; Security</b>.
        If it isn’t there, connect with a cable once.</p>
    </details>
  </>;
}

function AndroidSteps({ qr, cable }: Pairing) {
  return <>
    {cable ? <ol>
      <li>On your phone, open <b>Settings › Developer options</b> and turn on <b>USB debugging</b>.</li>
      <li>Plug your phone into this computer and unlock it.</li>
      <li>Tap <b>Allow</b> when your phone asks.</li>
    </ol> : <ol>
      <li>Join the same Wi-Fi as this computer.</li>
      <li>On your phone, open <b>Settings › Developer options › Wireless debugging</b> and turn it on.</li>
      <li>Tap <b>Pair device with QR code</b> and scan {qr ? "this code" : "the code shown here"}.</li>
    </ol>}
    {qr && <QrCode rows={qr} />}
    {!cable && <p>Prefer a cable? Turn on USB debugging in Developer options, plug your phone in and tap Allow.</p>}
    <details>
      <summary>No Developer options?</summary>
      <p>Open <b>Settings › About phone</b> and tap <b>Build number</b> seven times. On some phones it’s under
        Software information. Pairing over Wi-Fi needs Android 11 or later.</p>
    </details>
  </>;
}

function Steps({ engine, onBack }: { engine: PhoneConnection; onBack: () => void }) {
  const { platform, error, host, progress, state } = engine;
  const { phone } = systems[platform];
  const pairing = progress?.pairing;
  const download = progress?.download;
  let footer: ReactNode;
  if (state === "desktop") footer = <p>Use the desktop app to connect a phone.</p>;
  else if (progress) {
    footer = <footer role="status">
      {pairing ? <span className="device-dot" /> : <LoaderCircle className="android-busy" size={15} />}
      {pairing?.allow ? "Tap Allow on your phone" : pairing && platform === "android" ? `Waiting for your ${phone}…` : progress.label}
    </footer>;
  } else if (error) {
    footer = <><p role="alert">{error}</p><button className="device-connect" onClick={() => void engine.add()}>Try again</button></>;
  } else if (state === "setup" && platform === "android") {
    footer = <>
      <p>Build needs to set this up once. It takes about 320 MB of space.
        By continuing, you accept the <AndroidLicense />.</p>
      <button className="device-connect" onClick={() => void engine.add(true)}><Download size={16} />Set up &amp; continue</button>
    </>;
  }
  return <>
    <header>
      <button className="phone-back" title="Back" aria-label="Back" onClick={onBack}><ArrowLeft size={16} /></button>
      <h3>{pairing?.code ? "Enter this code on your iPhone" : `Connect your ${phone}`}</h3>
    </header>
    {pairing?.code ? <p className="phone-code" role="status" aria-label={pairing.code.split("").join(" ")}>{pairing.code}</p> :
      platform === "ios" ? <IosSteps host={host ?? pairing?.name} cable={pairing?.cable} /> : <AndroidSteps {...pairing} />}
    <div className="phone-status">
      {footer}
      {download && <progress aria-label={progress?.label} max={download.total} value={download.total && download.bytes} />}
    </div>
  </>;
}

export default function PhoneSetup({ engine, onBack }: { engine: PhoneConnection; onBack: () => void }) {
  const { error, phone, progress, state } = engine;
  return <div className="android-setup phone-setup">
    <section className="device-setup" data-busy={!!progress} aria-label="Phone connection">
      {!phone ? <Steps engine={engine} onBack={onBack} /> : <>
        {progress ? <LoaderCircle className="android-busy" /> : <Smartphone />}
        <h3 role="status">{progress ? progress.label : error && state !== "lost" ? `Couldn’t connect ${phone.name}` : `${phone.name} is disconnected`}</h3>
        {error && !progress && <p role="alert">{error}</p>}
        {progress ? <button className="device-connect" onClick={engine.cancel}>Cancel</button> :
          <button className="device-connect" onClick={() => void engine.connect(phone.id)}>{error ? "Try again" : "Connect"}</button>}
      </>}
    </section>
  </div>;
}
