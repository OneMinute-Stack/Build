import type { VirtualDevice } from "../../hooks/useVirtualDevice";
import { ChevronDown, Ellipsis, Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { PhoneConnections } from "../../hooks/usePhone";
import { phonePlatforms, type Phone, type Platform } from "../../services/phoneEngine";
import { androidPhone, iphone, newPhone, pixel, simulator, virtualDevices } from "../../services/devices";

export function DeviceOptions({ label, children }: { label: string; children: ReactNode }) {
  return <details className="device-options" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }} onKeyDown={event => {
    if (event.key === "Escape") {
      event.currentTarget.open = false;
      event.currentTarget.querySelector("summary")?.focus();
    }
  }}>
    <summary aria-label={label} title={label}><Ellipsis size={16} /></summary>
    <div onMouseDown={event => event.preventDefault()} onClick={event => {
      const menu = event.currentTarget.closest("details")!;
      menu.open = false;
      menu.querySelector("summary")?.focus();
    }}>{children}</div>
  </details>;
}

export function PhoneIcon({ android }: { android?: boolean }) {
  return <svg aria-hidden="true" width="17" height="29" viewBox="0 0 17 29" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
    <rect x="1" y="1" width="15" height="27" rx="4" />
    <path d={android ? "M8.3 4h.4" : "M7 4h3"} />
  </svg>;
}

type Row = { key: string; name: string; detail: string; android?: boolean; select: () => void; remove?: () => void };

function DeviceList({ rows, selected, running }: { rows: Row[]; selected: number; running: boolean }) {
  return <div className="device-list">
    {selected >= 0 && <div className="device-selection" style={{ transform: `translateY(calc(${selected * 100}% + ${selected * 4}px))` }}>
      {running && <span className="device-dot" />}
    </div>}
    {rows.map(({ key, name, detail, android, select, remove }, index) => <div className="device-item" key={key}>
      <button className="device-row" aria-pressed={index === selected} onClick={select}>
        <PhoneIcon android={android} />
        <span>{name}<small>{detail}</small></span>
      </button>
      {remove && <button className="device-remove" title="Remove" aria-label={"Remove " + name} onClick={remove}><Trash2 size={14} /></button>}
    </div>)}
  </div>;
}

export default function DeviceSidebar({ selected, running, onSelect, phones, onRemove, engines }: {
  selected: number; running: boolean; onSelect: (index: number) => void;
  engines: Record<Platform, VirtualDevice>; phones: PhoneConnections; onRemove: (platform: Platform, phone: Phone) => void;
}) {
  const [physical, setPhysical] = useState(true);
  const [virtual, setVirtual] = useState(true);
  const own = phonePlatforms.flatMap(platform => {
    const engine = phones[platform];
    const device = platform === "ios" ? iphone : androidPhone;
    return engine.phones.map(phone => {
      const { id, name } = phone;
      const session = engine.session?.id === id ? engine.session : null;
      return {
        key: platform + id, name, android: device === androidPhone,
        detail: !session ? "Not connected" : session.wireless ? "Wi-Fi" : "Cable",
        selected: selected === device && engine.phone?.id === id,
        select() {
          onSelect(device);
          if (!session) void engine.connect(id);
        },
        remove: () => onRemove(platform, phone),
      };
    });
  });
  function choose(index: number, id = "") {
    const engine = index === simulator ? engines.ios : engines.android;
    engine.select(id);
    onSelect(index);
  }
  const saved = virtualDevices.flatMap(index => {
    const engine = index === simulator ? engines.ios : engines.android;
    return engine.saved.map(model => ({
      key: engine.platform + model.id, name: model.name, android: index === pixel,
      detail: (index === simulator ? "iOS " : "Android ") + model.version,
      selected: index === selected && model.id === engine.model?.id,
      select: () => choose(index, model.id),
    }));
  });
  function create() {
    setVirtual(true);
    choose(virtualDevices.includes(selected) ? selected : virtualDevices[0]);
  }
  function add() {
    setPhysical(true);
    onSelect(newPhone);
  }
  return <div className="device-sidebar">
    <header>
      <h2>Devices</h2>
      <DeviceOptions label="Manage devices">
        <button onClick={() => { setVirtual(!virtual); setPhysical(!virtual); }}>{virtual ? "Collapse" : "Expand"} all</button>
        <button onClick={create}>Create virtual device</button>
        <button onClick={add}>Connect a device</button>
      </DeviceOptions>
    </header>
    <div className="device-section-heading">
      <button className="device-section" aria-expanded={virtual} onClick={() => setVirtual(!virtual)}>
        <ChevronDown size={15} /> Virtual devices
      </button>
      <button className="device-create" title="Create virtual device" aria-label="Create virtual device" onClick={create}>
        <Plus size={16} />
      </button>
    </div>
    {virtual && saved.length > 0 && <DeviceList selected={saved.findIndex(row => row.selected)} running={running} rows={saved} />}
    <hr />
    <button className="device-section" aria-expanded={physical} onClick={() => setPhysical(!physical)}>
      <ChevronDown size={15} /> Physical devices
    </button>
    {physical && <div className="device-physical">
      {own.length ? <DeviceList selected={own.findIndex(row => row.selected)} running={running} rows={own} /> : <p>No devices connected</p>}
      <button className="device-connect" onClick={add}><Plus size={16} /> Connect</button>
    </div>}
  </div>;
}
