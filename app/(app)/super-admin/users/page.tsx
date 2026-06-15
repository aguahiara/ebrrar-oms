import { requirePermission, adminListUsersEnriched } from "@/lib/auth";
import UsersTable from "./users-table";

export const dynamic = "force-dynamic";

export default async function SuperAdminUsersPage() {
  await requirePermission("manage_users");
  const users = await adminListUsersEnriched();
  return (
    <div className="max-w-7xl mx-auto">
      <div className="mb-6">
        <h1 className="text-xl font-bold text-zinc-900 dark:text-zinc-50">
          Users &amp; Roles
        </h1>
        <p className="text-sm text-zinc-500 mt-0.5">
          Manage user accounts, role assignments, and access status.
        </p>
      </div>
      <UsersTable initialUsers={users} />
    </div>
  );
}
