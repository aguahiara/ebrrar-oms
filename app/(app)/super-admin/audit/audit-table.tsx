"use client";

import React, { useState, useEffect, useCallback } from "react";
import type { EnrichedAuditEvent } from "@/lib/auth-types";
import { ROLE_LABELS } from "@/lib/permissions";
import { formatDateTime } from "@/lib/date-format";

// ─── Constants ────────────────────────────────────────────────────────────────

const PAGE_SIZE = 50;

const EVENT_LABELS: Record<string, string> = {
  user_profile_created:       "Profile created",
  user_profile_updated:       "Profile updated",
  invitation_created:         "User invited",
  invitation_resent:          "Invitation resent",
  invitation_cancelled:       "Invitation cancelled",
  password_reset_sent:        "Password reset sent",
  password_reset_failed:      "Password reset failed",
  user_suspended:             "User suspended",
  user_reactivated:           "User reactivated",
  user_deactivated:           "User deactivated",
  role_assigned:              "Role assigned",
  role_deactivated:           "Role removed",
  default_role_changed:       "Default role changed",
  unauthorized_access_attempt:"Unauthorised access attempt",
};

const EVENT_COLOUR: Record<string, string> = {
  user_suspended:               "text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-950/30 dark:border-amber-800",
  user_deactivated:             "text-red-700 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-950/30 dark:border-red-800",
  unauthorized_access_attempt:  "text-red-700 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-950/30 dark:border-red-800",
  invitation_cancelled:         "text-red-700 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-950/30 dark:border-red-800",
  user_reactivated:             "text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-950/30 dark:border-emerald-800",
  invitation_created:           "text-blue-700 bg-blue-50 border-blue-200 dark:text-blue-400 dark:bg-blue-950/30 dark:border-blue-800",
  invitation_resent:            "text-blue-700 bg-blue-50 border-blue-200 dark:text-blue-400 dark:bg-blue-950/30 dark:border-blue-800",
  password_reset_sent:          "text-violet-700 bg-violet-50 border-violet-200 dark:text-violet-400 dark:bg-violet-950/30 dark:border-violet-800",
  password_reset_failed:        "text-red-700 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-950/30 dark:border-red-800",
};

const DEFAULT_COLOUR =
  "text-zinc-600 bg-zinc-100 border-zinc-200 dark:text-zinc-300 dark:bg-zinc-800 dark:border-zinc-700";

const ACTOR_ROLE_OPTIONS = [
  { value: "", label: "All roles" },
  { value: "ebrrar_super_admin", label: ROLE_LABELS["ebrrar_super_admin"] },
  { value: "ebrrar_operations_admin", label: ROLE_LABELS["ebrrar_operations_admin"] },
  { value: "corporate_admin", label: ROLE_LABELS["corporate_admin"] },
  { value: "kitchen_operations", label: ROLE_LABELS["kitchen_operations"] },
];

// ─── Component ────────────────────────────────────────────────────────────────

export default function AuditTable({ eventTypes }: { eventTypes: string[] }) {
  const [events, setEvents] = useState<EnrichedAuditEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  // Filters
  const [eventType, setEventType] = useState("");
  const [actorRole, setActorRole] = useState("");
  const [targetEmail, setTargetEmail] = useState("");
  const [targetEmailInput, setTargetEmailInput] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (eventType)    params.set("eventType", eventType);
    if (actorRole)    params.set("actorRole", actorRole);
    if (targetEmail)  params.set("targetEmail", targetEmail);
    if (dateFrom)     params.set("dateFrom", dateFrom + "T00:00:00Z");
    if (dateTo)       params.set("dateTo", dateTo + "T23:59:59Z");

    fetch(`/api/super-admin/audit?${params}`)
      .then((r) => r.json())
      .then((data: { events?: EnrichedAuditEvent[]; total?: number; error?: string }) => {
        if (data.error) { setError(data.error); setLoading(false); return; }
        setEvents(data.events ?? []);
        setTotal(data.total ?? 0);
        setLoading(false);
      })
      .catch(() => { setError("Failed to load audit log."); setLoading(false); });
  }, [page, eventType, actorRole, targetEmail, dateFrom, dateTo]);

  useEffect(() => { load(); }, [load]);

  function applyTargetEmail() {
    setTargetEmail(targetEmailInput.trim());
    setPage(1);
  }

  function resetFilters() {
    setEventType("");
    setActorRole("");
    setTargetEmail("");
    setTargetEmailInput("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  }

  const hasFilters = eventType || actorRole || targetEmail || dateFrom || dateTo;

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-xl font-bold text-zinc-900 dark:text-zinc-50">Audit trail</h1>
        <p className="text-sm text-zinc-500 mt-0.5">
          User and role management actions — {total.toLocaleString()} event{total !== 1 ? "s" : ""}
        </p>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 p-4">
        <div className="flex flex-wrap gap-3 items-end">
          {/* Action type */}
          <div className="flex flex-col gap-1 min-w-[180px]">
            <label className="text-xs font-medium text-zinc-500">Action type</label>
            <select
              value={eventType}
              onChange={(e) => { setEventType(e.target.value); setPage(1); }}
              className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              <option value="">All actions</option>
              {eventTypes.map((t) => (
                <option key={t} value={t}>{EVENT_LABELS[t] ?? t}</option>
              ))}
            </select>
          </div>

          {/* Actor role */}
          <div className="flex flex-col gap-1 min-w-[180px]">
            <label className="text-xs font-medium text-zinc-500">Actor role</label>
            <select
              value={actorRole}
              onChange={(e) => { setActorRole(e.target.value); setPage(1); }}
              className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {ACTOR_ROLE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>

          {/* Target email */}
          <div className="flex flex-col gap-1 min-w-[220px]">
            <label className="text-xs font-medium text-zinc-500">Target user email</label>
            <div className="flex gap-1.5">
              <input
                type="email"
                placeholder="user@example.com"
                value={targetEmailInput}
                onChange={(e) => setTargetEmailInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") applyTargetEmail(); }}
                className="flex-1 px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <button
                onClick={applyTargetEmail}
                className="px-3 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 text-sm hover:bg-zinc-200 dark:hover:bg-zinc-700 transition"
              >
                Go
              </button>
            </div>
          </div>

          {/* Date from */}
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-zinc-500">From</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
              className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          {/* Date to */}
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-zinc-500">To</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
              className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          {/* Reset */}
          {hasFilters && (
            <button
              onClick={resetFilters}
              className="self-end px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 text-zinc-500 text-sm hover:text-zinc-800 dark:hover:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
        {error && (
          <div className="px-6 py-4 text-sm text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border-b border-red-200 dark:border-red-800">
            {error}
          </div>
        )}

        {loading ? (
          <div className="px-6 py-12 text-center text-sm text-zinc-400">Loading…</div>
        ) : events.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm text-zinc-400">
              {hasFilters ? "No events match the current filters." : "No audit events recorded yet."}
            </p>
            {hasFilters && (
              <button
                onClick={resetFilters}
                className="mt-3 text-sm text-emerald-600 hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-100 dark:border-zinc-800">
                  <th className="px-4 py-3 text-left text-xs font-semibold text-zinc-500 uppercase tracking-wide whitespace-nowrap">Date / Time</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-zinc-500 uppercase tracking-wide">Action</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-zinc-500 uppercase tracking-wide hidden md:table-cell">Actor</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-zinc-500 uppercase tracking-wide hidden lg:table-cell">Target user</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-zinc-500 uppercase tracking-wide hidden xl:table-cell">Details</th>
                  <th className="px-4 py-3 w-8"></th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => {
                  const isOpen = expanded === e.id;
                  const colour = EVENT_COLOUR[e.event_type] ?? DEFAULT_COLOUR;
                  const label = EVENT_LABELS[e.event_type] ?? e.event_type;
                  const hasDetail = e.before || e.after;

                  return (
                    <React.Fragment key={e.id}>
                      <tr
                        className={`border-b border-zinc-100 dark:border-zinc-800 last:border-0 ${hasDetail ? "cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/50" : ""}`}
                        onClick={() => hasDetail && setExpanded(isOpen ? null : e.id)}
                      >
                        {/* Date */}
                        <td className="px-4 py-3 text-xs text-zinc-400 tabular-nums whitespace-nowrap align-top">
                          {formatDateTime(e.created_at)}
                        </td>

                        {/* Action badge */}
                        <td className="px-4 py-3 align-top">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border ${colour}`}>
                            {label}
                          </span>
                        </td>

                        {/* Actor */}
                        <td className="px-4 py-3 hidden md:table-cell align-top">
                          {e.actor_name ? (
                            <div>
                              <p className="text-xs font-medium text-zinc-700 dark:text-zinc-200">{e.actor_name}</p>
                              {e.actor_email && (
                                <p className="text-xs text-zinc-400 mt-0.5">{e.actor_email}</p>
                              )}
                              {e.actor_role && (
                                <p className="text-xs text-zinc-400 mt-0.5 font-mono">{e.actor_role}</p>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-zinc-400">{e.actor_role ?? "—"}</span>
                          )}
                        </td>

                        {/* Target */}
                        <td className="px-4 py-3 hidden lg:table-cell align-top">
                          {e.target_name || e.target_email ? (
                            <div>
                              {e.target_name && (
                                <p className="text-xs font-medium text-zinc-700 dark:text-zinc-200">{e.target_name}</p>
                              )}
                              {e.target_email && (
                                <p className="text-xs text-zinc-400 mt-0.5">{e.target_email}</p>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-zinc-400">—</span>
                          )}
                        </td>

                        {/* Details summary */}
                        <td className="px-4 py-3 hidden xl:table-cell align-top max-w-xs">
                          <EventSummary event={e} />
                        </td>

                        {/* Expand toggle */}
                        <td className="px-4 py-3 align-top">
                          {hasDetail && (
                            <button
                              onClick={(ev) => { ev.stopPropagation(); setExpanded(isOpen ? null : e.id); }}
                              className="text-zinc-300 hover:text-zinc-500 dark:text-zinc-600 dark:hover:text-zinc-300 transition"
                              title={isOpen ? "Collapse" : "Expand"}
                            >
                              {isOpen ? "▲" : "▼"}
                            </button>
                          )}
                        </td>
                      </tr>

                      {/* Expanded detail row */}
                      {isOpen && (
                        <tr className="bg-zinc-50 dark:bg-zinc-800/40 border-b border-zinc-100 dark:border-zinc-800">
                          <td colSpan={6} className="px-6 py-4">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                              {e.before && (
                                <div>
                                  <p className="font-semibold text-zinc-500 mb-1.5 uppercase tracking-wide">Before</p>
                                  <pre className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg p-3 text-zinc-700 dark:text-zinc-300 overflow-x-auto whitespace-pre-wrap break-all">
                                    {JSON.stringify(e.before, null, 2)}
                                  </pre>
                                </div>
                              )}
                              {e.after && (
                                <div>
                                  <p className="font-semibold text-zinc-500 mb-1.5 uppercase tracking-wide">After</p>
                                  <pre className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg p-3 text-zinc-700 dark:text-zinc-300 overflow-x-auto whitespace-pre-wrap break-all">
                                    {JSON.stringify(e.after, null, 2)}
                                  </pre>
                                </div>
                              )}
                            </div>
                            {(e.ip_address || e.user_agent) && (
                              <div className="mt-3 pt-3 border-t border-zinc-200 dark:border-zinc-700 flex flex-wrap gap-4 text-xs text-zinc-400">
                                {e.ip_address && <span>IP: {e.ip_address}</span>}
                                {e.user_agent && <span className="truncate max-w-md">UA: {e.user_agent}</span>}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-zinc-100 dark:border-zinc-800">
            <span className="text-xs text-zinc-400">
              Page {page} of {totalPages} &mdash; {total.toLocaleString()} total events
            </span>
            <div className="flex gap-2">
              <button
                disabled={page === 1}
                onClick={() => setPage((p) => p - 1)}
                className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                ← Previous
              </button>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed transition"
              >
                Next →
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Event summary helper ─────────────────────────────────────────────────────

function EventSummary({ event: e }: { event: EnrichedAuditEvent }) {
  const after = e.after as Record<string, unknown> | null;
  const before = e.before as Record<string, unknown> | null;

  if (e.event_type === "role_assigned" && after?.role) {
    return <span className="text-xs text-zinc-500">Role → <span className="font-mono">{String(after.role)}</span></span>;
  }
  if (e.event_type === "role_deactivated" && before?.role) {
    return <span className="text-xs text-zinc-500">Removed <span className="font-mono">{String(before.role)}</span></span>;
  }
  if (e.event_type === "default_role_changed" && after?.default_role) {
    return <span className="text-xs text-zinc-500">Default → <span className="font-mono">{String(after.default_role)}</span></span>;
  }
  if (e.event_type === "user_profile_updated" && after) {
    const fields = Object.keys(after).filter((k) => k !== "updated_by");
    return <span className="text-xs text-zinc-500">Fields: {fields.join(", ")}</span>;
  }
  if ((e.event_type === "invitation_created" || e.event_type === "invitation_resent") && after?.role) {
    return <span className="text-xs text-zinc-500">Role: <span className="font-mono">{String(after.role)}</span>{after.email_sent === false ? " (email failed)" : ""}</span>;
  }
  if (e.event_type === "password_reset_sent" && after?.email) {
    return <span className="text-xs text-zinc-400">{String(after.email)}</span>;
  }
  return <span className="text-zinc-300 dark:text-zinc-600">—</span>;
}
