"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { MealCategory, MealCategoryMapping } from "@/lib/kitchen-types";

// Units remain a controlled list. Categories come from the Meal Category
// Master (/api/meal-categories) — never hardcoded.
const UNITS = ["Scoops", "Grams", "Slices", "Pieces"] as const;

type LocalMapping = {
  _key: string;
  id?: string;
  meal_name: string;
  meal_category: string;
  unit: string;
  status: "Active" | "Inactive";
};

function blankMapping(categories: MealCategory[]): LocalMapping {
  const first = categories[0];
  return {
    _key: crypto.randomUUID(),
    meal_name: "",
    meal_category: first?.name ?? "",
    unit: first?.default_unit ?? "Scoops",
    status: "Active",
  };
}

export default function MealMappingsPage() {
  const router = useRouter();

  const [mappings, setMappings] = useState<LocalMapping[]>([]);
  const [categories, setCategories] = useState<MealCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let alive = true;

    Promise.all([
      fetch("/api/meal-mappings").then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load mappings.");
        return data as MealCategoryMapping[];
      }),
      fetch("/api/meal-categories?active=true").then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load categories.");
        return data as MealCategory[];
      }),
    ])
      .then(([rows, cats]) => {
        if (!alive) return;
        setCategories(cats);
        setMappings(
          rows.map((m) => ({
            _key: m.id,
            id: m.id,
            meal_name: m.meal_name,
            meal_category: m.meal_category,
            unit: m.unit,
            status: m.status,
          })),
        );
        setLoading(false);
        setLoadError(null);
      })
      .catch((err) => {
        if (!alive) return;
        setLoadError(err instanceof Error ? err.message : "Failed to load mappings.");
        setLoading(false);
      });

    return () => { alive = false; };
  }, [refreshKey]);

  function addMapping() {
    setMappings((prev) => [blankMapping(categories), ...prev]);
  }

  function removeMapping(key: string) {
    setMappings((prev) => prev.filter((m) => m._key !== key));
  }

  function updateMapping(key: string, field: keyof LocalMapping, value: string) {
    setMappings((prev) =>
      prev.map((m) => {
        if (m._key !== key) return m;
        const next = { ...m, [field]: value };
        // Changing category resets the unit to that category's default
        // (still editable afterwards).
        if (field === "meal_category") {
          const cat = categories.find((c) => c.name === value);
          next.unit = cat?.default_unit ?? m.unit;
        }
        return next;
      }),
    );
  }

  async function handleSave() {
    setSaveError(null);
    setSaveSuccess(null);

    const names = new Set<string>();
    for (const m of mappings) {
      if (!m.meal_name.trim()) {
        setSaveError("Every mapping needs a meal name.");
        return;
      }
      const key = m.meal_name.trim().toLowerCase();
      if (names.has(key)) {
        setSaveError(`Duplicate mapping for "${m.meal_name.trim()}".`);
        return;
      }
      names.add(key);
    }

    setSaving(true);
    try {
      const res = await fetch("/api/meal-mappings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mappings: mappings.map((m) => ({
            meal_name: m.meal_name.trim(),
            meal_category: m.meal_category,
            unit: m.unit,
            status: m.status,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Save failed.");
      setSaveSuccess("Mappings saved.");
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  }

  const visible = filter.trim()
    ? mappings.filter((m) =>
        m.meal_name.toLowerCase().includes(filter.trim().toLowerCase()),
      )
    : mappings;

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center bg-zinc-50 dark:bg-black">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Loading…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex flex-1 items-center justify-center bg-zinc-50 dark:bg-black">
        <p className="text-sm text-red-600 dark:text-red-400">{loadError}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 bg-zinc-50 px-4 py-12 font-sans dark:bg-black">
      <main className="mx-auto w-full max-w-4xl">
        <header className="mb-8">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                Kitchen planning
              </p>
              <h1 className="mt-1 text-3xl font-semibold text-zinc-900 dark:text-zinc-50">
                Meal Category Mappings
              </h1>
              <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
                Maps each meal or side to its portion category and counting unit. Meals
                without an Active mapping are flagged in the Exception Report instead of
                being estimated.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => router.push("/portion-profiles")}
                className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700 shadow-sm hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                ← Back
              </button>
              <button
                onClick={() => router.push("/portion-profiles/meal-categories")}
                className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700 shadow-sm hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Meal Categories
              </button>
              <button
                onClick={handleSave}
                disabled={saving}
                className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-900 dark:hover:bg-zinc-200"
              >
                {saving ? "Saving…" : "Save All"}
              </button>
            </div>
          </div>

          {saveError && (
            <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
              {saveError}
            </p>
          )}
          {saveSuccess && (
            <p className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
              {saveSuccess}
            </p>
          )}
        </header>

        <section className="rounded-xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          <div className="flex items-center justify-between gap-4 border-b border-zinc-100 px-6 py-4 dark:border-zinc-800">
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search meals…"
              className="w-56 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-sm text-zinc-900 shadow-sm placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
            />
            <button
              onClick={addMapping}
              className="rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 shadow-sm hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              + Add Mapping
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900">
                  {["Meal Name", "Category", "Unit", "Status", ""].map((h) => (
                    <th
                      key={h}
                      className="px-4 py-2.5 text-left text-xs font-medium text-zinc-500 dark:text-zinc-400"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-6 text-center text-sm text-zinc-500 dark:text-zinc-400"
                    >
                      {filter ? "No mappings match your search." : "No mappings yet."}
                    </td>
                  </tr>
                ) : (
                  visible.map((m) => (
                    <tr key={m._key} className="border-b border-zinc-100 dark:border-zinc-800">
                      <td className="px-4 py-2">
                        <input
                          type="text"
                          value={m.meal_name}
                          onChange={(e) => updateMapping(m._key, "meal_name", e.target.value)}
                          placeholder="e.g. Jollof Rice"
                          className="w-48 rounded border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
                        />
                      </td>
                      <td className="px-4 py-2">
                        <select
                          value={m.meal_category}
                          onChange={(e) =>
                            updateMapping(m._key, "meal_category", e.target.value)
                          }
                          className="w-36 rounded border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
                        >
                          {/* Current value stays selectable even if the category
                              is now inactive or missing from the master. */}
                          {m.meal_category &&
                            !categories.some((c) => c.name === m.meal_category) && (
                              <option value={m.meal_category}>
                                {m.meal_category} (inactive)
                              </option>
                            )}
                          {categories.map((c) => (
                            <option key={c.id} value={c.name}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-2">
                        <select
                          value={m.unit}
                          onChange={(e) => updateMapping(m._key, "unit", e.target.value)}
                          className="w-28 rounded border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
                        >
                          {UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-2">
                        <select
                          value={m.status}
                          onChange={(e) => updateMapping(m._key, "status", e.target.value)}
                          className={`w-24 rounded border px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-zinc-400 ${
                            m.status === "Active"
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                              : "border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400"
                          }`}
                        >
                          <option value="Active">Active</option>
                          <option value="Inactive">Inactive</option>
                        </select>
                      </td>
                      <td className="px-4 py-2">
                        <button
                          onClick={() => removeMapping(m._key)}
                          title="Remove mapping"
                          className="rounded px-1.5 py-0.5 text-xs text-red-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950 dark:hover:text-red-400"
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="border-t border-zinc-100 px-6 py-3 dark:border-zinc-800">
            <p className="text-xs text-zinc-400 dark:text-zinc-500">
              Changes are applied when you press Save All. Inactive mappings are ignored by
              the kitchen calculation.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
