"use client";

import { useState, useMemo, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { UserListRow } from "@/lib/auth-types";
import { ROLE_LABELS } from "@/lib/permissions";

// ─── Badges ──────────────────────────────────────────────────────────────────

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

const INV_BADGE: Record<string, string> = {
  pending:
    "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-400 dark:border-blue-800",
  accepted:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800",
  expired:
    "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700",
  cancelled:
    "bg-red-50 text-red-600 border-red-200 dark:bg-red-950/40 dark:text-red-400 dark:border-red-800",
};

function Badge({
  value,
  map,
}: {
  value: string | null;
  map: Record<string, string>;
}) {
  if (!value) return <span className="text-zinc-300 dark:text-zinc-600">—</span>;
  const cls =
    map[value] ??
    "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700";
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border capitalize ${cls}`}
    >
      {value}
    </span>
  );
}

function fmt(dateStr: string | null | undefined) {
  if (!dateStr) return "—";
  return new Date(dateStr).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// ─── Row ──────────────────────────────────────────────────────────────────────

function UserRow({
  user,
  onAction,
  isPending,
}: {
  user: UserListRow;
  onAction: (id: string, action: string) => void;
  isPending: boolean;
}) {
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);

  const activeRoles = user.roles.filter((r) => r.active);
  const roleLabel = activeRoles.map((r) => ROLE_LABELS[r.role]).join(", ") || "—";
  const customerLabel =
    activeRoles
      .map((r) => r.customer_name)
      .filter(Boolean)
      .join(", ") || "—";

  const lastChanged = user.status_changed_at ?? user.updated_at;

  return (
    <>
      <tr className="border-b border-zinc-100 dark:border-zinc-800 last:border-0 hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
        {/* Name */}
        <td className="px-4 py-3 font-medium text-zinc-900 dark:text-zinc-50 whitespace-nowrap">
          <a
            href={`/super-admin/users/${user.id}`}
            className="hover:text-emerald-600 dark:hover:text-emerald-400 transition"
          >
            {user.full_name}
          </a>
        </td>

        {/* Email */}
        <td className="px-4 py-3 text-zinc-500 text-sm hidden sm:table-cell max-w-[14rem] truncate">
          {user.email}
        </td>

        {/* Role */}
        <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400 text-sm hidden md:table-cell">
          {roleLabel}
        </td>

        {/* Customer */}
        <td className="px-4 py-3 text-zinc-500 text-sm hidden lg:table-cell">
          {customerLabel}
        </td>

        {/* Status */}
        <td className="px-4 py-3">
          <Badge value={user.status} map={STATUS_BADGE} />
        </td>

        {/* Invitation */}
        <td className="px-4 py-3 hidden xl:table-cell">
          <Badge value={user.latest_invitation_status} map={INV_BADGE} />
        </td>

        {/* Created */}
        <td className="px-4 py-3 text-zinc-400 text-xs hidden xl:table-cell whitespace-nowrap">
          {fmt(user.created_at)}
        </td>

        {/* Last changed */}
        <td className="px-4 py-3 text-zinc-400 text-xs hidden 2xl:table-cell whitespace-nowrap">
          {fmt(lastChanged)}
        </td>

        {/* Actions */}
        <td className="px-4 py-3 text-right">
          <div className="flex items-center justify-end gap-1.5 flex-wrap">
            {user.status === "active" && (
              <button
                onClick={() => onAction(user.id, "suspend")}
                disabled={isPending}
                className="px-2.5 py-1 rounded text-xs font-medium border border-amber-300 text-amber-700 dark:border-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-40 transition"
              >
                Suspend
              </button>
            )}
            {(user.status === "suspended" || user.status === "inactive") && (
              <button
                onClick={() => onAction(user.id, "reactivate")}
                disabled={isPending}
                className="px-2.5 py-1 rounded text-xs font-medium border border-emerald-300 text-emerald-700 dark:border-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-40 transition"
              >
                Reactivate
              </button>
            )}
            {user.status !== "inactive" && (
              <>
                {confirmDeactivate ? (
                  <span className="flex items-center gap-1">
                    <span className="text-xs text-zinc-500 dark:text-zinc-400">
                      Confirm?
                    </span>
                    <button
                      onClick={() => {
                        setConfirmDeactivate(false);
                        onAction(user.id, "deactivate");
                      }}
                      disabled={isPending}
                      className="px-2 py-0.5 rounded text-xs font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-40 transition"
                    >
                      Yes
                    </button>
                    <button
                      onClick={() => setConfirmDeactivate(false)}
                      className="px-2 py-0.5 rounded text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition"
                    >
                      No
                    </button>
                  </span>
                ) : (
                  <button
                    onClick={() => setConfirmDeactivate(true)}
                    disabled={isPending}
                    className="px-2.5 py-1 rounded text-xs font-medium border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-40 transition"
                  >
                    Deactivate
                  </button>
                )}
              </>
            )}
            <a
              href={`/super-admin/users/${user.id}`}
              className="px-2.5 py-1 rounded text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition"
            >
              Edit →
            </a>
          </div>
        </td>
      </tr>
    </>
  );
}

// ─── Table ────────────────────────────────────────────────────────────────────

export default function UsersTable({
  initialUsers,
}: {
  initialUsers: UserListRow[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  const filtered = useMemo(() => {
    let list = initialUsers;
    if (statusFilter) list = list.filter((u) => u.status === statusFilter);
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(
        (u) =>
          u.full_name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q),
      );
    }
    return list;
  }, [initialUsers, search, statusFilter]);

  async function handleAction(profileId: string, action: string) {
    setRowErrors((prev) => ({ ...prev, [profileId]: "" }));
    try {
      const res = await fetch(`/api/admin/users/${profileId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setRowErrors((prev) => ({
          ...prev,
          [profileId]: data.error ?? "Action failed.",
        }));
        return;
      }
      startTransition(() => router.refresh());
    } catch {
      setRowErrors((prev) => ({
        ...prev,
        [profileId]: "Network error. Please try again.",
      }));
    }
  }

  return (
    <div>
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name or email…"
          className="w-full max-w-xs px-3.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-transparent transition"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="invited">Invited</option>
          <option value="suspended">Suspended</option>
          <option value="inactive">Inactive</option>
        </select>
        <span className="ml-auto text-xs text-zinc-400">
          {filtered.length} user{filtered.length !== 1 ? "s" : ""}
        </span>
        <a
          href="/admin/invitations"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 transition"
        >
          + Invite user
        </a>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 font-semibold uppercase tracking-wider">
              <th className="px-4 py-3 text-left">Name</th>
              <th className="px-4 py-3 text-left hidden sm:table-cell">Email</th>
              <th className="px-4 py-3 text-left hidden md:table-cell">Role</th>
              <th className="px-4 py-3 text-left hidden lg:table-cell">Customer</th>
              <th className="px-4 py-3 text-left">Status</th>
              <th className="px-4 py-3 text-left hidden xl:table-cell">Invitation</th>
              <th className="px-4 py-3 text-left hidden xl:table-cell">Created</th>
              <th className="px-4 py-3 text-left hidden 2xl:table-cell">Last changed</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={9}
                  className="px-4 py-10 text-center text-zinc-400 text-sm"
                >
                  {search || statusFilter
                    ? "No users match your filters."
                    : "No users found."}
                </td>
              </tr>
            ) : (
              filtered.flatMap((user) => [
                <UserRow
                  key={user.id}
                  user={user}
                  onAction={handleAction}
                  isPending={isPending}
                />,
                rowErrors[user.id] ? (
                  <tr
                    key={`${user.id}-err`}
                    className="border-b border-zinc-100 dark:border-zinc-800"
                  >
                    <td
                      colSpan={9}
                      className="px-4 py-2 text-xs text-red-600 dark:text-red-400"
                    >
                      {rowErrors[user.id]}
                    </td>
                  </tr>
                ) : null,
              ])
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
