"use client";

import { useEffect, useMemo, useState } from "react";
import { apiJson, inputClass } from "./_shared";

export type PickedMenuItem = {
  id: string;
  canonical_name: string;
  service_week_start: string;
  day_of_week: string;
  category: string | null;
};

type Week = { menu_version_id: string; service_week_start: string; status: string };
type Item = {
  id: string;
  service_week_start: string;
  day_of_week: string;
  canonical_name: string;
  category: string | null;
  status: string;
};

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];

/**
 * Structured picker over the existing published GLOBAL menu: select an exact
 * service week, then a weekday, then a menu item. Never falls back to another
 * week. Calls onSelect with the chosen item (or null).
 */
export function MenuItemPicker({
  selectedId,
  onSelect,
}: {
  selectedId: string | null;
  onSelect: (item: PickedMenuItem | null) => void;
}) {
  const [weeks, setWeeks] = useState<Week[]>([]);
  const [versionId, setVersionId] = useState("");
  const [day, setDay] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    apiJson<Week[]>("/api/direct-ordering/menu-catalog")
      .then((w) => {
        if (alive) setWeeks(w);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : "Failed to load weeks.");
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!versionId) return; // cleared in the week onChange (no setState in effect body)
    let alive = true;
    apiJson<Item[]>(`/api/direct-ordering/menu-catalog?versionId=${versionId}`)
      .then((i) => {
        if (alive) setItems(i);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : "Failed to load items.");
      });
    return () => {
      alive = false;
    };
  }, [versionId]);

  const visibleItems = useMemo(
    () => items.filter((i) => !day || i.day_of_week === day),
    [items, day],
  );

  return (
    <div className="space-y-2">
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <select
          className={`${inputClass} w-auto`}
          value={versionId}
          onChange={(e) => {
            const v = e.target.value;
            setVersionId(v);
            onSelect(null);
            if (!v) setItems([]);
          }}
        >
          <option value="">Select published week…</option>
          {weeks.map((w) => (
            <option key={w.menu_version_id} value={w.menu_version_id}>
              Week of {w.service_week_start}
            </option>
          ))}
        </select>
        <select className={`${inputClass} w-auto`} value={day} onChange={(e) => setDay(e.target.value)} disabled={!versionId}>
          <option value="">All days</option>
          {DAYS.map((d) => (
            <option key={d} value={d}>{d}</option>
          ))}
        </select>
        <select
          className={`${inputClass} w-auto`}
          value={selectedId ?? ""}
          disabled={!versionId}
          onChange={(e) => {
            const item = items.find((i) => i.id === e.target.value);
            onSelect(
              item
                ? {
                    id: item.id,
                    canonical_name: item.canonical_name,
                    service_week_start: item.service_week_start,
                    day_of_week: item.day_of_week,
                    category: item.category,
                  }
                : null,
            );
          }}
        >
          <option value="">Select menu item…</option>
          {visibleItems.map((i) => (
            <option key={i.id} value={i.id}>
              {i.day_of_week} · {i.canonical_name}
              {i.category ? ` (${i.category})` : ""}
            </option>
          ))}
        </select>
      </div>
      {weeks.length === 0 && !error && (
        <p className="text-xs text-zinc-500">No published global menu weeks available.</p>
      )}
    </div>
  );
}
