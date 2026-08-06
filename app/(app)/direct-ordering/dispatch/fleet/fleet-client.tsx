"use client";

import { useEffect, useState } from "react";
import { PageHeader, Banner, Pill, Card, inputClass, primaryBtn, apiJson } from "../../_shared";

type Driver = { id: string; name: string; mobile: string | null; active: boolean };
type Vehicle = { id: string; registration_number: string; description: string | null; active: boolean };

export default function FleetClient() {
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dName, setDName] = useState("");
  const [dMobile, setDMobile] = useState("");
  const [vReg, setVReg] = useState("");
  const [vDesc, setVDesc] = useState("");

  const load = () => {
    apiJson<{ drivers: Driver[] }>("/api/direct-ordering/dispatch/drivers").then((d) => setDrivers(d.drivers)).catch((e) => setError(e.message));
    apiJson<{ vehicles: Vehicle[] }>("/api/direct-ordering/dispatch/vehicles").then((v) => setVehicles(v.vehicles)).catch((e) => setError(e.message));
  };
  useEffect(load, []);

  const addDriver = async () => {
    setError(null);
    try {
      await apiJson("/api/direct-ordering/dispatch/drivers", { method: "POST", body: JSON.stringify({ name: dName, mobile: dMobile || null }) });
      setDName(""); setDMobile(""); load();
    } catch (e) { setError(e instanceof Error ? e.message : "Failed."); }
  };
  const addVehicle = async () => {
    setError(null);
    try {
      await apiJson("/api/direct-ordering/dispatch/vehicles", { method: "POST", body: JSON.stringify({ registrationNumber: vReg, description: vDesc || null }) });
      setVReg(""); setVDesc(""); load();
    } catch (e) { setError(e instanceof Error ? e.message : "Failed."); }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <PageHeader title="Drivers & Vehicles" description="Minimal operational directory for direct-order dispatch." />
      <Banner error={error} />
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <h2 className="mb-3 text-sm font-semibold text-zinc-700 dark:text-zinc-300">Drivers</h2>
          <div className="mb-3 flex flex-wrap gap-2">
            <input className={`${inputClass} !w-40`} placeholder="Name" value={dName} onChange={(e) => setDName(e.target.value)} />
            <input className={`${inputClass} !w-40`} placeholder="Mobile" value={dMobile} onChange={(e) => setDMobile(e.target.value)} />
            <button className={primaryBtn} disabled={!dName.trim()} onClick={() => void addDriver()}>Add</button>
          </div>
          <ul className="space-y-1 text-sm">
            {drivers.map((d) => (
              <li key={d.id} className="flex items-center justify-between">
                <span>{d.name} <span className="text-xs text-zinc-400">{d.mobile ?? ""}</span></span>
                <Pill tone={d.active ? "green" : "zinc"}>{d.active ? "active" : "inactive"}</Pill>
              </li>
            ))}
            {drivers.length === 0 && <li className="text-zinc-400">No drivers yet.</li>}
          </ul>
        </Card>
        <Card>
          <h2 className="mb-3 text-sm font-semibold text-zinc-700 dark:text-zinc-300">Vehicles</h2>
          <div className="mb-3 flex flex-wrap gap-2">
            <input className={`${inputClass} !w-40`} placeholder="Registration" value={vReg} onChange={(e) => setVReg(e.target.value)} />
            <input className={`${inputClass} !w-40`} placeholder="Description" value={vDesc} onChange={(e) => setVDesc(e.target.value)} />
            <button className={primaryBtn} disabled={!vReg.trim()} onClick={() => void addVehicle()}>Add</button>
          </div>
          <ul className="space-y-1 text-sm">
            {vehicles.map((v) => (
              <li key={v.id} className="flex items-center justify-between">
                <span>{v.registration_number} <span className="text-xs text-zinc-400">{v.description ?? ""}</span></span>
                <Pill tone={v.active ? "green" : "zinc"}>{v.active ? "active" : "inactive"}</Pill>
              </li>
            ))}
            {vehicles.length === 0 && <li className="text-zinc-400">No vehicles yet.</li>}
          </ul>
        </Card>
      </div>
    </div>
  );
}
