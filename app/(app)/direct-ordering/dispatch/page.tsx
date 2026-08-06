import Link from "next/link";
import { requirePermission } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";

// Packaging & Dispatch landing. Requires the manifest read permission; links to
// the manifest, batch board and fleet directory per the operator's capabilities.
export default async function DispatchLandingPage() {
  const session = await requirePermission("view_direct_manifest");
  const role = session.selectedRole.role;
  const canDispatch = hasPermission(role, "manage_direct_dispatch");

  const cardCls =
    "block rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 hover:border-emerald-400";

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <h1 className="text-2xl font-bold text-zinc-900 dark:text-zinc-50">Packaging &amp; Dispatch</h1>
      <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
        Prepare, verify, assign and dispatch released direct customer orders. Approving an order for production
        is not the same as dispatching it — a day must be released before its packaging manifest appears.
      </p>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <Link href="/direct-ordering/manifest" className={cardCls}>
          <h2 className="font-semibold text-zinc-900 dark:text-zinc-100">Packaging Manifest</h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Released orders grouped by zone and route, with packaging and per-order dispatch actions.
          </p>
        </Link>
        {canDispatch && (
          <>
            <Link href="/direct-ordering/dispatch/batches" className={cardCls}>
              <h2 className="font-semibold text-zinc-900 dark:text-zinc-100">Dispatch Batches</h2>
              <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
                Group delivery orders, assign a driver and dispatch as a route.
              </p>
            </Link>
            <Link href="/direct-ordering/dispatch/fleet" className={cardCls}>
              <h2 className="font-semibold text-zinc-900 dark:text-zinc-100">Drivers &amp; Vehicles</h2>
              <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
                Maintain the minimal driver and vehicle directory used for assignment.
              </p>
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
