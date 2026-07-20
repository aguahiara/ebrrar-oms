"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { isCalendarDate } from "@/lib/calendar-date";
import type { AssumptionSeverity } from "@/lib/kitchen-types";

type Customer = { id: string; display_name: string };

type AssumptionRow = {
  id: string;
  service_day: string;
  customer_id: string | null;
  customer_name?: string;
  order_ref: string | null;
  meal_name: string | null;
  issue: string;
  system_action: string;
  severity: AssumptionSeverity;
  created_at: string;
};

function SeverityBadge({ severity }: { severity: AssumptionSeverity }) {
  const styles: Record<AssumptionSeverity, string> = {
    Assumption: "bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200",
    Warning: "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200",
    Error: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${styles[severity]}`}
    >
      {severity}
    </span>
  );
}

function AssumptionsReport() {
  const searchParams = useSearchParams();

  const [serviceDay, setServiceDay] = useState(searchParams.get("day") ?? "");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [filterCustomerId, setFilterCustomerId] = useState("");
  const [filterSeverity, setFilterSeverity] = useState("");

  const [rows, setRows] = useState<AssumptionRow[] | null>(null);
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

  const load = useCallback(
    async (day: string, customerId: string, severity: string) => {
      if (!isCalendarDate(day)) {
        setError("Pick a valid service date first.");
        return;
      }
      setError(null);
      setLoading(true);
      try {
        const params = new URLSearchParams({ day });
        if (customerId) params.set("customerId", customerId);
        if (severity) params.set("severity", severity);
        const res = await fetch(`/api/production-quantities/assumptions?${params}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load report.");
        setRows(data as AssumptionRow[]);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load report.");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  // Auto-load when arriving with ?day= (e.g. from the Kitchen Summary banner).
  useEffect(() => {
    const day = searchParams.get("day");
    if (day && isCalendarDate(day)) {
      void load(day, "", "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const errorCount = (rows ?? []).filter((r) => r.severity === "Error").length;

  return (
    <div className="flex flex-1 bg-zinc-50 px-4 py-12 font-sans dark:bg-black">
      <main className="mx-auto w-full max-w-5xl">
        <header className="mb-8">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                Kitchen planning
              </p>
              <h1 className="mt-1 text-3xl font-semibold text-zinc-900 dark:text-zinc-50">
                Exception / Assumption Report
              </h1>
              <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
                Assumptions and missing information recorded during kitchen quantity
                calculation. Error items are excluded from production totals.
              </p>
            </div>
            <Link
              href="/production-quantities/kitchen-summary"
              className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700 shadow-sm hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              ← Kitchen Summary
            </Link>
          </div>
        </header>

        {/* Filters */}
        <div className="mb-6 flex flex-wrap items-end gap-3">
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
              className="w-52 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
            >
              <option value="">All customers</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.display_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Severity
            </label>
            <select
              value={filterSeverity}
              onChange={(e) => setFilterSeverity(e.target.value)}
              className="w-36 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:outline-none focus:ring-2 focus:ring-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
            >
              <option value="">All</option>
              <option value="Assumption">Assumption</option>
              <option value="Warning">Warning</option>
              <option value="Error">Error</option>
            </select>
          </div>
          <button
            onClick={() => void load(serviceDay, filterCustomerId, filterSeverity)}
            disabled={loading}
            className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-900 dark:hover:bg-zinc-200"
          >
            {loading ? "Loading…" : "Load Report"}
          </button>
        </div>

        {error && (
          <p className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
            {error}
          </p>
        )}

        {rows !== null && (
          <>
            {errorCount > 0 && (
              <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
                {errorCount} Error item{errorCount === 1 ? "" : "s"} excluded from
                production totals — resolve before releasing to the kitchen.
              </p>
            )}

            <section className="rounded-xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-zinc-100 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900">
                      {[
                        "Date",
                        "Customer",
                        "Order Ref",
                        "Meal",
                        "Issue",
                        "System Action",
                        "Severity",
                      ].map((h) => (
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
                    {rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400"
                        >
                          No assumptions or exceptions recorded for this date. Generate the
                          Kitchen Production Summary first if you expected results.
                        </td>
                      </tr>
                    ) : (
                      rows.map((r) => (
                        <tr
                          key={r.id}
                          className={`border-b border-zinc-100 dark:border-zinc-800 ${
                            r.severity === "Error" ? "bg-red-50/50 dark:bg-red-950/20" : ""
                          }`}
                        >
                          <td className="px-4 py-2 whitespace-nowrap tabular-nums text-zinc-500 dark:text-zinc-400">
                            {r.service_day}
                          </td>
                          <td className="px-4 py-2 text-zinc-900 dark:text-zinc-50">
                            {r.customer_name ?? "—"}
                          </td>
                          <td className="px-4 py-2 text-zinc-600 dark:text-zinc-300">
                            {r.order_ref ?? "—"}
                          </td>
                          <td className="px-4 py-2 text-zinc-600 dark:text-zinc-300">
                            {r.meal_name ?? "—"}
                          </td>
                          <td className="px-4 py-2 text-zinc-900 dark:text-zinc-50">
                            {r.issue}
                          </td>
                          <td className="px-4 py-2 text-zinc-600 dark:text-zinc-300">
                            {r.system_action}
                          </td>
                          <td className="px-4 py-2">
                            <SeverityBadge severity={r.severity} />
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

export default function AssumptionsPage() {
  // useSearchParams requires a Suspense boundary in the App Router.
  return (
    <Suspense fallback={null}>
      <AssumptionsReport />
    </Suspense>
  );
}
