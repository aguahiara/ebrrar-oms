"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { MealCategory } from "@/lib/kitchen-types";

// Units remain a controlled list; categories themselves are configurable.
const UNITS = ["Scoops", "Grams", "Slices", "Pieces"] as const;

type LocalCategory = {
  _key: string;
  id?: string;
  name: string;
  default_unit: string;
  status: "Active" | "Inactive";
  sort_order: number;
};

function blankCategory(sortOrder: number): LocalCategory {
  return {
    _key: crypto.randomUUID(),
    name: "",
    default_unit: "Scoops",
    status: "Active",
    sort_order: sortOrder,
  };
}

export default function MealCategoriesPage() {
  const router = useRouter();

  const [categories, setCategories] = useState<LocalCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let alive = true;

    fetch("/api/meal-categories")
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load categories.");
        return data as MealCategory[];
      })
      .then((rows) => {
        if (!alive) return;
        setCategories(
          rows.map((c) => ({
            _key: c.id,
            id: c.id,
            name: c.name,
            default_unit: c.default_unit,
            status: c.status,
            sort_order: c.sort_order,
          })),
        );
        setLoading(false);
        setLoadError(null);
      })
      .catch((err) => {
        if (!alive) return;
        setLoadError(err instanceof Error ? err.message : "Failed to load categories.");
        setLoading(false);
      });

    return () => { alive = false; };
  }, [refreshKey]);

  function addCategory() {
    const maxSort = categories.reduce((m, c) => Math.max(m, c.sort_order), 0);
    setCategories((prev) => [...prev, blankCategory(maxSort + 10)]);
  }

  function updateCategory(key: string, field: keyof LocalCategory, value: unknown) {
    setCategories((prev) =>
      prev.map((c) => (c._key === key ? { ...c, [field]: value } : c)),
    );
  }

  function removeNewCategory(key: string) {
    // Only unsaved rows can be removed; saved categories are set Inactive
    // instead (they may be referenced by meal mappings).
    setCategories((prev) => prev.filter((c) => c._key !== key || c.id));
  }

  async function handleSave() {
    setSaveError(null);
    setSaveSuccess(null);

    const names = new Set<string>();
    for (const c of categories) {
      if (!c.name.trim()) {
        setSaveError("Every category needs a name.");
        return;
      }
      const key = c.name.trim().toLowerCase();
      if (names.has(key)) {
        setSaveError(`Duplicate category "${c.name.trim()}".`);
        return;
      }
      names.add(key);
    }

    setSaving(true);
    try {
      const res = await fetch("/api/meal-categories", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          categories: categories.map((c) => ({
            id: c.id,
            name: c.name.trim(),
            default_unit: c.default_unit,
            status: c.status,
            sort_order: Number(c.sort_order) || 0,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Save failed.");
      setSaveSuccess("Categories saved.");
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  }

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
      <main className="mx-auto w-full max-w-3xl">
        <header className="mb-8">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                Operations settings
              </p>
              <h1 className="mt-1 text-3xl font-semibold text-zinc-900 dark:text-zinc-50">
                Meal Categories
              </h1>
              <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
                The Meal Category Master. Meal mappings and customer portion profiles are
                built from these categories — add new ones (e.g. Soup) without code changes.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => router.push("/portion-profiles/mappings")}
                className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700 shadow-sm hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Meal Mappings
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
          <div className="flex items-center justify-between border-b border-zinc-100 px-6 py-4 dark:border-zinc-800">
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">
              Categories
            </h2>
            <button
              onClick={addCategory}
              className="rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 shadow-sm hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              + Add Category
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900">
                  {["Name", "Default Unit", "Status", "Sort", ""].map((h) => (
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
                {categories.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-6 text-center text-sm text-zinc-500 dark:text-zinc-400"
                    >
                      No categories yet.
                    </td>
                  </tr>
                ) : (
                  categories.map((c) => (
                    <tr key={c._key} className="border-b border-zinc-100 dark:border-zinc-800">
                      <td className="px-4 py-2">
                        <input
                          type="text"
                          value={c.name}
                          onChange={(e) => updateCategory(c._key, "name", e.target.value)}
                          placeholder="e.g. Soup"
                          className="w-44 rounded border border-zinc-200 bg-white px-2 py-1 text-xs text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
                        />
                      </td>
                      <td className="px-4 py-2">
                        <select
                          value={c.default_unit}
                          onChange={(e) =>
                            updateCategory(c._key, "default_unit", e.target.value)
                          }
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
                          value={c.status}
                          onChange={(e) => updateCategory(c._key, "status", e.target.value)}
                          className={`w-24 rounded border px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-zinc-400 ${
                            c.status === "Active"
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                              : "border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400"
                          }`}
                        >
                          <option value="Active">Active</option>
                          <option value="Inactive">Inactive</option>
                        </select>
                      </td>
                      <td className="px-4 py-2">
                        <input
                          type="number"
                          value={c.sort_order}
                          onChange={(e) =>
                            updateCategory(c._key, "sort_order", Number(e.target.value))
                          }
                          className="w-16 rounded border border-zinc-200 bg-white px-2 py-1 text-right text-xs text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
                        />
                      </td>
                      <td className="px-4 py-2">
                        {!c.id && (
                          <button
                            onClick={() => removeNewCategory(c._key)}
                            title="Remove unsaved row"
                            className="rounded px-1.5 py-0.5 text-xs text-red-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950 dark:hover:text-red-400"
                          >
                            ✕
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="border-t border-zinc-100 px-6 py-3 dark:border-zinc-800">
            <p className="text-xs text-zinc-400 dark:text-zinc-500">
              Saved categories cannot be deleted because meal mappings may reference them —
              mark them Inactive instead. Inactive categories are excluded from production
              totals and flagged in the Exception Report.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
