"use client";

import { useCallback, useEffect, useState } from "react";
import { PageHeader, Banner, Pill, Card, inputClass, primaryBtn, subtleBtn, apiJson } from "../../_shared";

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
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    apiJson<{ drivers: Driver[] }>("/api/direct-ordering/dispatch/drivers").then((d) => setDrivers(d.drivers)).catch((e) => setError(e.message));
    apiJson<{ vehicles: Vehicle[] }>("/api/direct-ordering/dispatch/vehicles").then((v) => setVehicles(v.vehicles)).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    let alive = true;
    apiJson<{ drivers: Driver[] }>("/api/direct-ordering/dispatch/drivers").then((d) => alive && setDrivers(d.drivers)).catch((e) => alive && setError(e.message));
    apiJson<{ vehicles: Vehicle[] }>("/api/direct-ordering/dispatch/vehicles").then((v) => alive && setVehicles(v.vehicles)).catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, []);

  const run = useCallback(
    async (key: string, fn: () => Promise<unknown>) => {
      setBusy(key);
      setError(null);
      try {
        await fn();
        load();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed.");
      } finally {
        setBusy(null);
      }
    },
    [load],
  );

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <PageHeader title="Drivers & Vehicles" description="Minimal operational directory for direct-order dispatch." />
      <Banner error={error} />
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <h2 className="mb-3 text-sm font-semibold text-zinc-700 dark:text-zinc-300">Drivers</h2>
          <div className="mb-3 flex flex-wrap gap-2">
            <input className={`${inputClass} !w-36`} placeholder="Name" value={dName} onChange={(e) => setDName(e.target.value)} />
            <input className={`${inputClass} !w-36`} placeholder="Mobile" value={dMobile} onChange={(e) => setDMobile(e.target.value)} />
            <button
              className={primaryBtn}
              disabled={!dName.trim() || busy === "addDriver"}
              onClick={() =>
                run("addDriver", async () => {
                  await apiJson("/api/direct-ordering/dispatch/drivers", { method: "POST", body: JSON.stringify({ name: dName, mobile: dMobile || null }) });
                  setDName("");
                  setDMobile("");
                })
              }
            >
              Add
            </button>
          </div>
          <ul className="space-y-2 text-sm">
            {drivers.map((d) => (
              <DriverRow key={d.id} d={d} busy={busy} run={run} />
            ))}
            {drivers.length === 0 && <li className="text-zinc-400">No drivers yet.</li>}
          </ul>
        </Card>

        <Card>
          <h2 className="mb-3 text-sm font-semibold text-zinc-700 dark:text-zinc-300">Vehicles</h2>
          <div className="mb-3 flex flex-wrap gap-2">
            <input className={`${inputClass} !w-36`} placeholder="Registration" value={vReg} onChange={(e) => setVReg(e.target.value)} />
            <input className={`${inputClass} !w-36`} placeholder="Description" value={vDesc} onChange={(e) => setVDesc(e.target.value)} />
            <button
              className={primaryBtn}
              disabled={!vReg.trim() || busy === "addVehicle"}
              onClick={() =>
                run("addVehicle", async () => {
                  await apiJson("/api/direct-ordering/dispatch/vehicles", { method: "POST", body: JSON.stringify({ registrationNumber: vReg, description: vDesc || null }) });
                  setVReg("");
                  setVDesc("");
                })
              }
            >
              Add
            </button>
          </div>
          <ul className="space-y-2 text-sm">
            {vehicles.map((v) => (
              <VehicleRow key={v.id} v={v} busy={busy} run={run} />
            ))}
            {vehicles.length === 0 && <li className="text-zinc-400">No vehicles yet.</li>}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function DriverRow({
  d,
  busy,
  run,
}: {
  d: Driver;
  busy: string | null;
  run: (key: string, fn: () => Promise<unknown>) => Promise<void>;
}) {
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(d.name);
  const [mobile, setMobile] = useState(d.mobile ?? "");
  const patch = (body: Record<string, unknown>) =>
    apiJson(`/api/direct-ordering/dispatch/drivers/${d.id}`, { method: "PATCH", body: JSON.stringify(body) });

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-2 dark:border-zinc-800">
      {edit ? (
        <span className="flex flex-wrap items-center gap-1">
          <input className={`${inputClass} !w-32 !py-1 text-xs`} value={name} onChange={(e) => setName(e.target.value)} />
          <input className={`${inputClass} !w-28 !py-1 text-xs`} value={mobile} onChange={(e) => setMobile(e.target.value)} />
          <button className={subtleBtn} disabled={busy === `drv:${d.id}`} onClick={() => run(`drv:${d.id}`, async () => { await patch({ name, mobile: mobile || null }); setEdit(false); })}>
            Save
          </button>
          <button className={subtleBtn} onClick={() => setEdit(false)}>Cancel</button>
        </span>
      ) : (
        <span>
          {d.name} <span className="text-xs text-zinc-400">{d.mobile ?? ""}</span>
        </span>
      )}
      <span className="flex items-center gap-1.5">
        <Pill tone={d.active ? "green" : "zinc"}>{d.active ? "active" : "inactive"}</Pill>
        {!edit && (
          <>
            <button className={subtleBtn} onClick={() => setEdit(true)}>Edit</button>
            <button className={subtleBtn} disabled={busy === `drvA:${d.id}`} onClick={() => run(`drvA:${d.id}`, () => patch({ active: !d.active }))}>
              {d.active ? "Deactivate" : "Activate"}
            </button>
          </>
        )}
      </span>
    </li>
  );
}

function VehicleRow({
  v,
  busy,
  run,
}: {
  v: Vehicle;
  busy: string | null;
  run: (key: string, fn: () => Promise<unknown>) => Promise<void>;
}) {
  const [edit, setEdit] = useState(false);
  const [reg, setReg] = useState(v.registration_number);
  const [desc, setDesc] = useState(v.description ?? "");
  const patch = (body: Record<string, unknown>) =>
    apiJson(`/api/direct-ordering/dispatch/vehicles/${v.id}`, { method: "PATCH", body: JSON.stringify(body) });

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-2 dark:border-zinc-800">
      {edit ? (
        <span className="flex flex-wrap items-center gap-1">
          <input className={`${inputClass} !w-28 !py-1 text-xs`} value={reg} onChange={(e) => setReg(e.target.value)} />
          <input className={`${inputClass} !w-32 !py-1 text-xs`} value={desc} onChange={(e) => setDesc(e.target.value)} />
          <button className={subtleBtn} disabled={busy === `veh:${v.id}`} onClick={() => run(`veh:${v.id}`, async () => { await patch({ registrationNumber: reg, description: desc || null }); setEdit(false); })}>
            Save
          </button>
          <button className={subtleBtn} onClick={() => setEdit(false)}>Cancel</button>
        </span>
      ) : (
        <span>
          {v.registration_number} <span className="text-xs text-zinc-400">{v.description ?? ""}</span>
        </span>
      )}
      <span className="flex items-center gap-1.5">
        <Pill tone={v.active ? "green" : "zinc"}>{v.active ? "active" : "inactive"}</Pill>
        {!edit && (
          <>
            <button className={subtleBtn} onClick={() => setEdit(true)}>Edit</button>
            <button className={subtleBtn} disabled={busy === `vehA:${v.id}`} onClick={() => run(`vehA:${v.id}`, () => patch({ active: !v.active }))}>
              {v.active ? "Deactivate" : "Activate"}
            </button>
          </>
        )}
      </span>
    </li>
  );
}
