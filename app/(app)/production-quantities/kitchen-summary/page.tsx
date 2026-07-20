"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type {
  CustomerKitchenSummary,
  KitchenProductionSummary,
} from "@/lib/kitchen-types";
import { isCalendarDate } from "@/lib/calendar-date";

type Customer = { id: string; display_name: string };

// ─── Small display components ─────────────────────────────────────────────────

function StatCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: number | string;
  accent?: "red" | "amber";
}) {
  const border =
    accent === "red"
      ? "border-red-200 dark:border-red-800"
      : accent === "amber"
        ? "border-amber-200 dark:border-amber-800"
        : "border-zinc-200 dark:border-zinc-800";
  const text =
    accent === "red"
      ? "text-red-700 dark:text-red-300"
      : accent === "amber"
        ? "text-amber-700 dark:text-amber-300"
        : "text-zinc-900 dark:text-zinc-50";

  return (
    <div className={`rounded-xl border bg-white p-4 shadow-sm dark:bg-zinc-950 ${border}`}>
      <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
        {label}
      </p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${text}`}>{value}</p>
    </div>
  );
}

function CategoryBadge({ category }: { category: string }) {
  const styles: Record<string, string> = {
    "Rice Meal": "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200",
    Swallow: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200",
    "Other Meal": "bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200",
    Side: "bg-violet-100 text-violet-800 dark:bg-violet-900 dark:text-violet-200",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
        styles[category] ?? "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
      }`}
    >
      {category}
    </span>
  );
}

// ─── Per-customer section ─────────────────────────────────────────────────────

function CustomerSection({ summary }: { summary: CustomerKitchenSummary }) {
  return (
    <section className="rounded-xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
      <div className="border-b border-zinc-100 px-6 py-4 dark:border-zinc-800">
        <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">
          {summary.customer_name}
        </h2>
      </div>

      {/* Meal / Side Summary */}
      <div className="px-6 py-4">
        <h3 className="mb-3 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
          Meal / Side Summary
        </h3>
        {summary.meal_lines.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            No meal totals — check the Exception Report for flagged items.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900">
                  {[
                    "Meal / Item",
                    "Category",
                    "Order Count",
                    "Portion per Order",
                    "Total Required",
                    "Unit",
                  ].map((h) => (
                    <th
                      key={h}
                      className="px-3 py-2 text-left text-xs font-medium text-zinc-500 dark:text-zinc-400"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {summary.meal_lines.map((line) => (
                  <tr
                    key={`${line.meal_name}-${line.unit}`}
                    className="border-b border-zinc-100 dark:border-zinc-800"
                  >
                    <td className="px-3 py-2 font-medium text-zinc-900 dark:text-zinc-50">
                      {line.meal_name}
                    </td>
                    <td className="px-3 py-2">
                      <CategoryBadge category={line.meal_category} />
                    </td>
                    <td className="px-3 py-2 tabular-nums">{line.order_count}</td>
                    <td className="px-3 py-2 tabular-nums">
                      {line.portion_per_order} {line.unit}
                    </td>
                    <td className="px-3 py-2 font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
                      {line.total_kg !== null
                        ? `${line.total_kg} kg`
                        : `${line.total_required}`}
                    </td>
                    <td className="px-3 py-2 text-zinc-500 dark:text-zinc-400">
                      {line.total_kg !== null
                        ? `Kg (${line.portion_per_order} g portions)`
                        : line.unit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Protein Summary */}
      <div className="border-t border-zinc-100 px-6 py-4 dark:border-zinc-800">
        <h3 className="mb-3 text-sm font-semibold text-zinc-700 dark:text-zinc-300">
          Protein Summary
        </h3>
        {summary.protein_lines.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">No protein totals.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900">
                  {[
                    "Protein",
                    "Variant / Type / Cut / Size",
                    "Order Count",
                    "Portion per Order",
                    "Total Required",
                    "Unit",
                    "Kitchen Equivalent",
                  ].map((h) => (
                    <th
                      key={h}
                      className="px-3 py-2 text-left text-xs font-medium text-zinc-500 dark:text-zinc-400"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {summary.protein_lines.map((line) => (
                  <tr
                    key={`${line.protein_type}-${line.variant}`}
                    className="border-b border-zinc-100 dark:border-zinc-800"
                  >
                    <td className="px-3 py-2 font-medium text-zinc-900 dark:text-zinc-50">
                      {line.protein_type}
                    </td>
                    <td className="px-3 py-2 text-zinc-600 dark:text-zinc-300">
                      {line.variant}
                    </td>
                    <td className="px-3 py-2 tabular-nums">{line.order_count}</td>
                    <td className="px-3 py-2 tabular-nums">{line.portion_per_order}</td>
                    <td className="px-3 py-2 font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">
                      {line.total_required}
                    </td>
                    <td className="px-3 py-2 text-zinc-500 dark:text-zinc-400">{line.unit}</td>
                    <td className="px-3 py-2 text-zinc-600 dark:text-zinc-300">
                      {line.kitchen_equivalent}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function KitchenSummaryPage() {
  const [serviceDay, setServiceDay] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [filterCustomerId, setFilterCustomerId] = useState("");
  const [releasedOnly, setReleasedOnly] = useState(true);

  const [report, setReport] = useState<KitchenProductionSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/customers/full")
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) setCustomers(data as Customer[]);
      })
      .catch(() => {
        /* customer filter stays empty; report still works */
      });
  }, []);

  async function handleGenerate() {
    setError(null);
    if (!isCalendarDate(serviceDay)) {
      setError("Pick a valid service date first.");
      return;
    }
    setLoading(true);
    setReport(null);
    try {
      const res = await fetch("/api/production-quantities/kitchen-summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          service_day: serviceDay,
          customer_id: filterCustomerId || undefined,
          released_only: releasedOnly,
          save_assumptions: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to generate summary.");
      setReport(data as KitchenProductionSummary);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate summary.");
    } finally {
      setLoading(false);
    }
  }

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
                Kitchen Production Summary
              </h1>
              <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
                Meal and protein quantities per customer, calculated from portion profiles
                and meal category mappings.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Link
                href="/production-quantities"
                className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700 shadow-sm hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Legacy Quantities
              </Link>
              <Link
                href="/production-quantities/assumptions"
                className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-700 shadow-sm hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                Exception Report
              </Link>
            </div>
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
          <label className="flex items-center gap-2 pb-2.5 text-sm text-zinc-700 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={releasedOnly}
              onChange={(e) => setReleasedOnly(e.target.checked)}
              className="rounded border-zinc-300"
            />
            Released customers only
          </label>
          <button
            onClick={handleGenerate}
            disabled={loading}
            className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-900 dark:hover:bg-zinc-200"
          >
            {loading ? "Generating…" : "Generate"}
          </button>
        </div>

        {error && (
          <p className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
            {error}
          </p>
        )}

        {report && (
          <>
            {/* Summary stats */}
            <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
              <StatCard label="Total Orders" value={report.summary.total_orders} />
              <StatCard label="Customers" value={report.summary.customer_count} />
              <StatCard
                label="Assumptions"
                value={report.summary.assumption_count + report.summary.warning_count}
                accent={report.summary.warning_count > 0 ? "amber" : undefined}
              />
              <StatCard
                label="Errors (excluded)"
                value={report.summary.error_count}
                accent={report.summary.error_count > 0 ? "red" : undefined}
              />
            </div>

            {(report.summary.error_count > 0 || report.summary.warning_count > 0) && (
              <p className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
                Some items were flagged during calculation.{" "}
                <Link
                  href={`/production-quantities/assumptions?day=${report.service_day}`}
                  className="font-medium underline"
                >
                  Review the Exception / Assumption Report →
                </Link>
              </p>
            )}

            {report.customers.length === 0 ? (
              <p className="rounded-xl border border-zinc-200 bg-white px-6 py-10 text-center text-sm text-zinc-500 shadow-sm dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">
                No orders found for this date
                {releasedOnly ? " among released customers. Try unticking “Released customers only” to preview." : "."}
              </p>
            ) : (
              <div className="space-y-6">
                {report.customers.map((c) => (
                  <CustomerSection key={c.customer_id} summary={c} />
                ))}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
