"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { isCalendarDate } from "@/lib/calendar-date";
import type { ManifestRow } from "@/lib/kitchen-types";

type Customer = { id: string; display_name: string };

type ManifestResponse = {
  service_day: string;
  rows: ManifestRow[];
};

function SourceBadge({ source }: { source: ManifestRow["source"] }) {
  const styles: Record<ManifestRow["source"], string> = {
    Uploaded: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
    Manual: "bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200",
    Special: "bg-violet-100 text-violet-800 dark:bg-violet-900 dark:text-violet-200",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${styles[source]}`}
    >
      {source}
    </span>
  );
}

export default function PackingManifestPage() {
  const [serviceDay, setServiceDay] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [filterCustomerId, setFilterCustomerId] = useState("");

  const [manifest, setManifest] = useState<ManifestResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/customers/full")
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) setCustomers(data as Customer[]);
      })
      .catch(() => {});
  }, []);

  async function handleLoad() {
    setError(null);
    if (!isCalendarDate(serviceDay)) {
      setError("Pick a valid service date first.");
      return;
    }
    setLoading(true);
    setManifest(null);
    try {
      const params = new URLSearchParams({ day: serviceDay });
      if (filterCustomerId) params.set("customerId", filterCustomerId);
      const res = await fetch(`/api/production-quantities/manifest?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to build manifest.");
      setManifest(data as ManifestResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to build manifest.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-1 bg-zinc-50 px-4 py-12 font-sans dark:bg-black print:bg-white print:px-0 print:py-0">
      <main className="mx-auto w-full max-w-6xl">
        <header className="mb-8 print:mb-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400 print:hidden">
                Kitchen planning
              </p>
              <h1 className="mt-1 text-3xl font-semibold text-zinc-900 dark:text-zinc-50 print:text-xl">
                Packing / Customer Manifest
                {manifest && (
                  <span className="ml-3 text-lg font-normal text-zinc-500 print:text-base">
                    {manifest.service_day}
                  </span>
                )}
              </h1>
            </div>
            <div className="flex items-center gap-2 print:hidden">
              <Link
                href="/production-quantities/kitchen-summary"
                className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700 shadow-sm hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                ← Kitchen Summary
              </Link>
              {manifest && manifest.rows.length > 0 && (
                <button
                  onClick={() => window.print()}
                  className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700 shadow-sm hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  Print
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Filters */}
        <div className="mb-6 flex flex-wrap items-end gap-3 print:hidden">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Service Date
            </label>
            <input
              type="date"
              value={serviceDay}
              onChange={(e) => setServiceDay(e.target.value)}
              className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Customer
            </label>
            <select
              value={filterCustomerId}
              onChange={(e) => setFilterCustomerId(e.target.value)}
              className="w-56 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
            >
              <option value="">All customers</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.display_name}
                </option>
              ))}
            </select>
          </div>
          <button
            onClick={handleLoad}
            disabled={loading}
            className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-900 dark:hover:bg-zinc-200"
          >
            {loading ? "Loading…" : "Build Manifest"}
          </button>
        </div>

        {error && (
          <p className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
            {error}
          </p>
        )}

        {manifest && (
          <section className="rounded-xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-950 print:rounded-none print:border-0 print:shadow-none">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-100 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 print:bg-white">
                    {[
                      "S/N",
                      "Name",
                      "Customer",
                      "Location",
                      "Dept / Delivery Point",
                      "Meal",
                      "Protein 1",
                      "Protein 2",
                      "Protein 3",
                      "Side",
                      "Notes",
                      "Source",
                    ].map((h) => (
                      <th
                        key={h}
                        className="px-3 py-2.5 text-left text-xs font-medium text-zinc-500 dark:text-zinc-400"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {manifest.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={12}
                        className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400"
                      >
                        No order lines for this date.
                      </td>
                    </tr>
                  ) : (
                    manifest.rows.map((row) => (
                      <tr
                        key={row.serial}
                        className="border-b border-zinc-100 dark:border-zinc-800"
                      >
                        <td className="px-3 py-2 tabular-nums text-zinc-500 dark:text-zinc-400">
                          {row.serial}
                        </td>
                        <td className="px-3 py-2 font-medium text-zinc-900 dark:text-zinc-50">
                          {row.name}
                        </td>
                        <td className="px-3 py-2 text-zinc-600 dark:text-zinc-300">
                          {row.customer_name}
                        </td>
                        <td className="px-3 py-2 text-zinc-500 dark:text-zinc-400">
                          {row.location ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-zinc-500 dark:text-zinc-400">
                          {row.department ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-zinc-900 dark:text-zinc-50">
                          {row.meal}
                        </td>
                        <td className="px-3 py-2 text-zinc-600 dark:text-zinc-300">
                          {row.protein1 ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-zinc-600 dark:text-zinc-300">
                          {row.protein2 ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-zinc-600 dark:text-zinc-300">
                          {row.protein3 ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-zinc-600 dark:text-zinc-300">
                          {row.side ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-zinc-500 dark:text-zinc-400">
                          {row.notes ?? "—"}
                        </td>
                        <td className="px-3 py-2">
                          <SourceBadge source={row.source} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
