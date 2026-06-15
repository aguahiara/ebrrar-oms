"use client";

import { useState, useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { UserProfile, RoleAssignment, UserRole, AuditEvent } from "@/lib/auth-types";
import { ROLE_LABELS } from "@/lib/permissions";
import { formatDate, formatDateTime } from "@/lib/date-format";

type ProfileWithRoles = UserProfile & { roles: RoleAssignment[] };
type Customer = { id: string; display_name: string };

const ALL_ROLES: UserRole[] = [
  "ebrrar_super_admin",
  "ebrrar_operations_admin",
  "kitchen_operations",
  "corporate_admin",
  "corporate_employee",
  "management_viewer",
];

const ROLES_REQUIRING_CUSTOMER: UserRole[] = ["corporate_admin", "corporate_employee"];

const STATUS_BADGE: Record<string, string> = {
  active:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800",
  inactive:
    "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700",
  invited:
    "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-400 dark:border-blue-800",
  suspended:
    "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-400 dark:border-red-800",
};

const API = (id: string) => `/api/super-admin/users/${id}`;

async function safeJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text.trim()) throw new Error(`Empty response (HTTP ${res.status}).`);
  const parsed = JSON.parse(text) as Record<string, unknown>;
  if (!res.ok && "error" in parsed) throw new Error(parsed.error as string);
  return parsed as T;
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function UserDetailClient({
  user,
  actorAuthUserId,
}: {
  user: ProfileWithRoles;
  actorAuthUserId: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [actionSaving, setActionSaving] = useState(false);
  const [flash, setFlash] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const saving = actionSaving || isPending;
  const isSelf = actorAuthUserId === user.auth_user_id;

  function showFlash(type: "ok" | "err", text: string) {
    setFlash({ type, text });
    setTimeout(() => setFlash(null), 5000);
  }

  async function postAction(action: string, extra?: Record<string, unknown>) {
    setActionSaving(true);
    setFlash(null);
    try {
      const res = await fetch(API(user.id), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      await safeJson<{ ok: boolean }>(res);
      showFlash("ok", "Saved.");
      startTransition(() => router.refresh());
    } catch (err) {
      showFlash("err", err instanceof Error ? err.message : "Action failed.");
    } finally {
      setActionSaving(false);
    }
  }

  // ── Profile section ───────────────────────────────────────────────────────

  function ProfileSection() {
    const [editing, setEditing] = useState(false);
    const [fullName, setFullName] = useState(user.full_name);
    const [phone, setPhone] = useState(user.phone ?? "");
    const [editSaving, setEditSaving] = useState(false);

    async function save() {
      if (!fullName.trim()) return;
      setEditSaving(true);
      try {
        const res = await fetch(API(user.id), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ full_name: fullName, phone: phone || null }),
        });
        await safeJson<UserProfile>(res);
        showFlash("ok", "Profile updated.");
        setEditing(false);
        startTransition(() => router.refresh());
      } catch (err) {
        showFlash("err", err instanceof Error ? err.message : "Failed to save.");
      } finally {
        setEditSaving(false);
      }
    }

    return (
      <div className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">Profile</h2>
          {!editing && (
            <button
              onClick={() => setEditing(true)}
              className="text-xs text-emerald-600 hover:underline"
            >
              Edit
            </button>
          )}
        </div>

        {editing ? (
          <div className="space-y-4">
            <div>
              <label className="block text-xs text-zinc-500 mb-1.5">
                Full name <span className="text-red-500">*</span>
              </label>
              <input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-500 mb-1.5">Phone</label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+1 555 000 0000"
                className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div className="text-xs text-zinc-400">
              Email ({user.email}) is managed through Supabase Auth and cannot be changed here.
            </div>
            <div className="flex gap-2">
              <button
                onClick={save}
                disabled={editSaving || !fullName.trim()}
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-60 transition"
              >
                {editSaving ? "Saving…" : "Save"}
              </button>
              <button
                onClick={() => { setEditing(false); setFullName(user.full_name); setPhone(user.phone ?? ""); }}
                className="px-4 py-2 text-xs text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <div>
              <dt className="text-xs text-zinc-500">Email</dt>
              <dd className="text-zinc-900 dark:text-zinc-100 font-medium">{user.email}</dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">Full name</dt>
              <dd className="text-zinc-900 dark:text-zinc-100">{user.full_name}</dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">Phone</dt>
              <dd className="text-zinc-900 dark:text-zinc-100">{user.phone ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">Status</dt>
              <dd>
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border capitalize ${STATUS_BADGE[user.status] ?? ""}`}
                >
                  {user.status}
                </span>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">Member since</dt>
              <dd className="text-zinc-900 dark:text-zinc-100">{formatDate(user.created_at)}</dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">Last login</dt>
              <dd className="text-zinc-900 dark:text-zinc-100">{formatDate(user.last_login_at)}</dd>
            </div>
          </dl>
        )}
      </div>
    );
  }

  // ── Role section ──────────────────────────────────────────────────────────

  function RoleSection() {
    const [changing, setChanging] = useState(false);
    const activeRoles = user.roles.filter((r) => r.active);
    const inactiveRoles = user.roles.filter((r) => !r.active);
    const currentRole = activeRoles[0] ?? null;

    const [selectedRole, setSelectedRole] = useState<UserRole>(
      currentRole?.role ?? "ebrrar_operations_admin",
    );
    const [customerId, setCustomerId] = useState(currentRole?.customer_id ?? "");
    const [customers, setCustomers] = useState<Customer[]>([]);
    const [roleSaving, setRoleSaving] = useState(false);

    const needsCustomer = ROLES_REQUIRING_CUSTOMER.includes(selectedRole);

    useEffect(() => {
      if (changing && needsCustomer && customers.length === 0) {
        fetch("/api/customers/full")
          .then((r) => r.json())
          .then((data: Customer[]) => setCustomers(data))
          .catch(() => {});
      }
    }, [changing, needsCustomer, customers.length]);

    function openChange() {
      setSelectedRole(currentRole?.role ?? "ebrrar_operations_admin");
      setCustomerId(currentRole?.customer_id ?? "");
      setChanging(true);
    }

    async function saveRoleChange() {
      if (needsCustomer && !customerId) return;
      setRoleSaving(true);
      try {
        const res = await fetch(API(user.id), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "change_role",
            role: selectedRole,
            customer_id: needsCustomer ? customerId : null,
          }),
        });
        await safeJson<{ ok: boolean }>(res);
        showFlash("ok", "Role updated.");
        setChanging(false);
        startTransition(() => router.refresh());
      } catch (err) {
        showFlash("err", err instanceof Error ? err.message : "Failed to change role.");
      } finally {
        setRoleSaving(false);
      }
    }

    return (
      <div className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50">Role</h2>
          {!changing && (
            <button
              onClick={openChange}
              className="text-xs text-emerald-600 hover:underline"
            >
              {currentRole ? "Change role" : "Assign role"}
            </button>
          )}
        </div>

        {/* Current active role */}
        {!changing && (
          <>
            {currentRole ? (
              <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700">
                <span className="font-medium text-sm text-zinc-900 dark:text-zinc-100">
                  {ROLE_LABELS[currentRole.role]}
                </span>
                {currentRole.customer_name && (
                  <span className="text-xs text-zinc-400">— {currentRole.customer_name}</span>
                )}
                {currentRole.is_default && (
                  <span className="ml-auto px-1.5 py-0.5 rounded text-xs bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-800">
                    Default
                  </span>
                )}
              </div>
            ) : (
              <p className="text-sm text-zinc-400">No active role assigned.</p>
            )}

            {/* Inactive role history */}
            {inactiveRoles.length > 0 && (
              <details className="mt-3">
                <summary className="text-xs text-zinc-400 cursor-pointer hover:text-zinc-600 dark:hover:text-zinc-200">
                  {inactiveRoles.length} previous role{inactiveRoles.length !== 1 ? "s" : ""}
                </summary>
                <div className="mt-2 space-y-1.5">
                  {inactiveRoles.map((r) => (
                    <div
                      key={r.id}
                      className="px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-700 text-xs text-zinc-400 line-through"
                    >
                      {ROLE_LABELS[r.role]}
                      {r.customer_name && <span> — {r.customer_name}</span>}
                    </div>
                  ))}
                </div>
              </details>
            )}
          </>
        )}

        {/* Change role form */}
        {changing && (
          <div className="space-y-3">
            <div>
              <label className="block text-xs text-zinc-500 mb-1.5">New role</label>
              <select
                value={selectedRole}
                onChange={(e) => {
                  setSelectedRole(e.target.value as UserRole);
                  setCustomerId("");
                }}
                className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>

            {needsCustomer && (
              <div>
                <label className="block text-xs text-zinc-500 mb-1.5">
                  Customer <span className="text-red-500">*</span>
                </label>
                <select
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="">Select a customer…</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.display_name}
                    </option>
                  ))}
                </select>
                {customers.length === 0 && (
                  <p className="text-xs text-zinc-400 mt-1">Loading customers…</p>
                )}
              </div>
            )}

            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-700 dark:text-amber-400">
              The current role will be deactivated and replaced with the new one.
              Role history is preserved.
            </div>

            <div className="flex gap-2">
              <button
                onClick={saveRoleChange}
                disabled={roleSaving || (needsCustomer && !customerId)}
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-60 transition"
              >
                {roleSaving ? "Saving…" : "Save role"}
              </button>
              <button
                onClick={() => setChanging(false)}
                className="px-4 py-2 text-xs text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ── Status actions section ────────────────────────────────────────────────

  function StatusSection() {
    const [confirmAction, setConfirmAction] = useState<string | null>(null);

    return (
      <div className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 p-6">
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50 mb-4">
          Account status
        </h2>

        {isSelf && (
          <p className="text-xs text-zinc-400 mb-3">
            You are viewing your own account. Destructive actions require another active Super Admin to exist.
          </p>
        )}

        {confirmAction ? (
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-sm text-zinc-700 dark:text-zinc-300">
              {confirmAction === "suspend" && "Suspend this user?"}
              {confirmAction === "deactivate" && "Permanently deactivate? All role assignments will be removed."}
            </span>
            <button
              onClick={() => { postAction(confirmAction); setConfirmAction(null); }}
              disabled={saving}
              className={`px-3 py-1.5 rounded-lg text-white text-xs font-medium disabled:opacity-50 transition ${
                confirmAction === "deactivate"
                  ? "bg-red-600 hover:bg-red-700"
                  : "bg-amber-500 hover:bg-amber-600"
              }`}
            >
              {confirmAction === "suspend" ? "Yes, suspend" : "Yes, deactivate"}
            </button>
            <button
              onClick={() => setConfirmAction(null)}
              className="text-xs text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
            >
              Cancel
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {user.status === "active" && (
              <>
                <button
                  onClick={() => setConfirmAction("suspend")}
                  disabled={saving}
                  className="px-3 py-1.5 rounded-lg border border-amber-300 text-amber-700 dark:border-amber-700 dark:text-amber-400 text-xs font-medium hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50 transition"
                >
                  Suspend
                </button>
                <button
                  onClick={() => setConfirmAction("deactivate")}
                  disabled={saving}
                  className="px-3 py-1.5 rounded-lg border border-red-300 text-red-700 dark:border-red-700 dark:text-red-400 text-xs font-medium hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 transition"
                >
                  Deactivate
                </button>
              </>
            )}
            {(user.status === "suspended" || user.status === "inactive") && (
              <button
                onClick={() => postAction("reactivate")}
                disabled={saving}
                className="px-3 py-1.5 rounded-lg border border-emerald-300 text-emerald-700 dark:border-emerald-700 dark:text-emerald-400 text-xs font-medium hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50 transition"
              >
                Reactivate
              </button>
            )}
            {user.status === "invited" && (
              <p className="text-xs text-zinc-400">User has not yet accepted their invitation.</p>
            )}
          </div>
        )}
      </div>
    );
  }

  // ── Audit history ─────────────────────────────────────────────────────────

  function AuditSection() {
    const [events, setEvents] = useState<AuditEvent[]>([]);
    const [loading, setLoading] = useState(true);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);

    useEffect(() => {
      setLoading(true);
      fetch(`/api/admin/audit?targetId=${user.id}&page=${page}&pageSize=20`)
        .then((r) => r.json())
        .then((data: { events: AuditEvent[]; total: number }) => {
          setEvents(data.events ?? []);
          setTotal(data.total ?? 0);
          setLoading(false);
        })
        .catch(() => setLoading(false));
    }, [page]);

    return (
      <div className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 p-6">
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50 mb-4">
          Audit history
          {total > 0 && (
            <span className="ml-1 text-zinc-400 font-normal">({total})</span>
          )}
        </h2>

        {loading ? (
          <p className="text-sm text-zinc-400">Loading…</p>
        ) : events.length === 0 ? (
          <p className="text-sm text-zinc-400">No audit events for this user yet.</p>
        ) : (
          <>
            <div className="space-y-2">
              {events.map((e) => (
                <div key={e.id} className="flex items-start gap-3 text-xs">
                  <span className="text-zinc-400 shrink-0 tabular-nums pt-0.5">
                    {formatDateTime(e.created_at)}
                  </span>
                  <span className="font-mono text-zinc-600 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">
                    {e.event_type}
                  </span>
                  {e.actor_role && (
                    <span className="text-zinc-400">by {e.actor_role}</span>
                  )}
                </div>
              ))}
            </div>
            {total > 20 && (
              <div className="flex items-center gap-3 mt-4">
                <button
                  disabled={page === 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="text-xs text-emerald-600 hover:underline disabled:opacity-40"
                >
                  ← Previous
                </button>
                <span className="text-xs text-zinc-400">
                  Page {page} of {Math.ceil(total / 20)}
                </span>
                <button
                  disabled={page >= Math.ceil(total / 20)}
                  onClick={() => setPage((p) => p + 1)}
                  className="text-xs text-emerald-600 hover:underline disabled:opacity-40"
                >
                  Next →
                </button>
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  // ── Access & security section ─────────────────────────────────────────────

  function AccessSection() {
    const canReset = user.status === "active" || user.status === "suspended";
    const canResend = user.status === "invited";

    if (!canReset && !canResend) return null;

    async function accessAction(action: string, successMsg: string) {
      setActionSaving(true);
      setFlash(null);
      try {
        const res = await fetch(API(user.id), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        });
        await safeJson<{ ok: boolean }>(res);
        showFlash("ok", successMsg);
      } catch (err) {
        showFlash("err", err instanceof Error ? err.message : "Action failed.");
      } finally {
        setActionSaving(false);
      }
    }

    return (
      <div className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 p-6">
        <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-50 mb-1">
          Access &amp; security
        </h2>
        <p className="text-xs text-zinc-400 mb-4">
          Email will be sent to{" "}
          <span className="font-medium text-zinc-500">{user.email}</span>.
        </p>
        <div className="flex flex-wrap gap-2">
          {canReset && (
            <button
              onClick={() => accessAction("send_password_reset", "Password reset email sent.")}
              disabled={saving}
              className="px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 text-xs font-medium hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 transition"
            >
              Send password reset
            </button>
          )}
          {canResend && (
            <button
              onClick={() => accessAction("resend_invitation", "Invitation email sent.")}
              disabled={saving}
              className="px-3 py-1.5 rounded-lg border border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-400 text-xs font-medium hover:bg-blue-50 dark:hover:bg-blue-950/30 disabled:opacity-50 transition"
            >
              Resend invitation
            </button>
          )}
        </div>
      </div>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm">
        <a
          href="/super-admin/users"
          className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 transition"
        >
          ← Users &amp; Roles
        </a>
        <span className="text-zinc-300 dark:text-zinc-600">/</span>
        <span className="text-zinc-600 dark:text-zinc-300 font-medium">{user.full_name}</span>
      </div>

      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-bold text-zinc-900 dark:text-zinc-50">{user.full_name}</h1>
          <p className="text-sm text-zinc-500 mt-0.5">{user.email}</p>
        </div>
        <span
          className={`inline-flex items-center px-2.5 py-1 rounded-lg text-sm font-medium border capitalize ${STATUS_BADGE[user.status] ?? ""}`}
        >
          {user.status}
        </span>
      </div>

      {/* Flash message */}
      {flash && (
        <div
          className={`px-4 py-3 rounded-lg text-sm border ${
            flash.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-400"
              : "bg-red-50 border-red-200 text-red-700 dark:bg-red-950/40 dark:border-red-800 dark:text-red-400"
          }`}
        >
          {flash.text}
        </div>
      )}

      <ProfileSection />
      <RoleSection />
      <StatusSection />
      <AccessSection />
      <AuditSection />
    </div>
  );
}
