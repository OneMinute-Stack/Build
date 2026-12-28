import { phonePlatforms, type Platform } from "../../services/phoneEngine";
import { useState } from "react";
import { ChevronDown, Download, LoaderCircle, Play, Smartphone } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { downloadDetails, type DeviceDownload } from "../../services/virtualDevice";
import type { VirtualDevice } from "../../hooks/useVirtualDevice";
import { useModalDialog } from "../../hooks/useModalDialog";

const license = "https://developer.android.com/studio/terms";

export function DeleteVirtualDeviceDialog({ ios, name, onClose, onConfirm }: { ios: boolean; name: string; onClose: () => void; onConfirm: () => void }) {
  const dialog = useModalDialog();
  return <dialog ref={dialog} className="unsaved-dialog" aria-labelledby="delete-device-title"
    aria-describedby="delete-device-description" onCancel={onClose}>
    <h2 id="delete-device-title">Delete {name}?</h2>
    <p id="delete-device-description">{ios ?
      "Build will stop this simulator and permanently delete its apps and data. Xcode’s iOS runtime and your other simulators will stay intact." :
      "Build will stop the emulator and permanently delete its apps, data and snapshots. Your other devices and the shared Android SDK will stay intact."}</p>
    <div className="unsaved-actions">
      <button onClick={onClose}>Cancel</button>
      <button className="device-delete" onClick={onConfirm}>Delete {ios ? "simulator" : "emulator"}</button>
    </div>
  </dialog>;
}

function DownloadProgress({ label, download }: { label: string; download: DeviceDownload }) {
  const { percent, size, speed, eta } = downloadDetails(download);
  return <div className="android-download">
    <header>
      <h3 role="status">{label}</h3>
      {percent !== undefined && <strong>{percent}%</strong>}
    </header>
    <progress aria-label={label} max={100} value={percent} />
    <div className="android-download-details">
      <span>{size}</span>
      {speed && <span>{speed}{eta && " · " + eta}</span>}
    </div>
  </div>;
}

/** Google asks people to accept this before downloading its tools. */
export function AndroidLicense() {
  const [showUrl, setShowUrl] = useState(false);
  return <><button className="android-license" onClick={() => void openUrl(license).catch(() => setShowUrl(true))}>Android SDK licence</button>
    {showUrl && <small>{license}</small>}</>;
}

export default function VirtualDeviceSetup({ engine, onPlatform }: { engine: VirtualDevice; onPlatform: (platform: Platform) => void }) {
  const { error, model, result, progress, run } = engine;
  const [choice, setChoice] = useState("");
  const setup = result?.state === "setup" ? result : null;
  const catalog = result?.state === "models" ? result : null;
  const models = catalog?.models.filter(item => !engine.saved.some(saved => saved.id === item.id));
  const selected = models?.find(item => item.id === choice);
  const busy = !!progress || (!error && !result);
  const ios = engine.platform === "ios";
  const kind = ios ? "simulator" : "emulator";
  const platform = ios ? "iOS" : "Android";
  const title = error ? (engine.lastAction === "delete" ? "Couldn’t delete " + model?.name : "Couldn’t prepare " + platform) :
    result?.state === "ready" ? model?.name + " is stopped" : result?.state === "desktop" ? "Open Devices in Build" :
    model ? "Set up " + model.name : "Create a virtual device";
  return <div className="android-setup">
    <section className="device-setup" data-busy={busy} aria-label={platform + " " + kind}>
      {progress?.download ? <DownloadProgress label={progress.label} download={progress.download} /> :
        <h3 className="device-setup-heading" role="status">
          {busy ? <LoaderCircle className="android-busy" size={19} /> : <Smartphone size={19} />}
          {busy ? progress?.label || "Checking " + platform + " setup" : title}
        </h3>}
      {!busy && !model && phonePlatforms.length > 1 && <label className="device-model-field">Platform
        <select value={engine.platform} onChange={event => onPlatform(event.target.value as Platform)}>
          <option value="ios">iOS Simulator</option><option value="android">Android Emulator</option>
        </select>
        <ChevronDown aria-hidden="true" size={16} />
      </label>}
      {error && <><p role="alert">{error}</p><button className="device-connect" onClick={() => run("check")}>Check setup again</button></>}
      {catalog && models && !busy && (models.length ? <>
        <label className="device-model-field">Model
          <select required value={selected?.id ?? ""} onChange={event => setChoice(event.target.value)}>
            <option disabled value="">Choose a model</option>
            {models.map(item => <option key={item.id} value={item.id}>{item.name} · {platform} {item.version}</option>)}
          </select>
          <ChevronDown aria-hidden="true" size={16} />
        </label>
        {catalog.needsSdk && <p>Build will download Android 16. Allow about 2 GB for the download and 8 GB of free space. Review the <AndroidLicense /> before installing.</p>}
        <button className="device-connect" disabled={!selected}
          onClick={() => run(catalog.needsSdk ? "accept" : catalog.needsEngine ? "install" : "start", selected)}>
          <Play size={15} />{catalog.needsSdk ? "Accept & create" : catalog.needsEngine ? "Install & start" : "Create & start"}
        </button>
      </> : <p>All compatible {platform} models are already in your device list.</p>)}
      {setup && !busy && <>
        <p>{ios ? (setup.needsRuntime ?
          "Download the iOS runtime through Xcode to see compatible models. Allow about 9 GB for the download and 20 GB of free space." :
          "Build needs to install the simulator tools for this Mac.") : model ?
          "Build will repair the Android tools for this device." :
          "Install the Android command-line tools to see the available models."}</p>
        {!ios && setup.needsSdk && <p>Review the <AndroidLicense /> before installing.</p>}
        <button className="device-connect" onClick={() => run(setup.needsSdk ? "accept" : "install")}><Download size={16} />
          {setup.needsSdk ? "Accept & install" : setup.needsRuntime ? "Download iOS" : "Install & start"}
        </button>
      </>}
      {result?.state === "ready" && !busy && <button className="device-connect" onClick={() => run("start")}><Play size={15} />Start {kind}</button>}
      {result?.state === "desktop" && <p>Use the desktop app to install and run the {platform} {kind}.</p>}
    </section>
  </div>;
}
