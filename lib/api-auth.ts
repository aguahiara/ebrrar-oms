import "server-only";
import { NextResponse } from "next/server";
import { getAppSession } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import type { Permission } from "@/lib/permissions";
import type { AppSession } from "@/lib/auth-types";

/**
 * Guard a route handler by permission. Returns the session when allowed, or a
 * ready-to-return 401/403 response. Used by the Direct Customer Ordering admin
 * API routes, which have dynamic params and so cannot use withPermission's
 * fixed-arg wrapper directly.
 */
export async function guardPermission(
  permission: Permission,
): Promise<{ ok: true; session: AppSession } | { ok: false; response: NextResponse }> {
  const session = await getAppSession();
  if (!session) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (!hasPermission(session.selectedRole.role, permission)) {
    return { ok: false, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { ok: true, session };
}

/** Guard by ANY of several permissions (e.g. shared reference data). */
export async function guardAnyPermission(
  permissions: Permission[],
): Promise<{ ok: true; session: AppSession } | { ok: false; response: NextResponse }> {
  const session = await getAppSession();
  if (!session) {
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  if (!permissions.some((p) => hasPermission(session.selectedRole.role, p))) {
    return { ok: false, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { ok: true, session };
}

/** Turn a thrown error into a user-friendly JSON error response. */
export function jsonError(err: unknown, fallback = "Request failed", status = 400): NextResponse {
  const message = err instanceof Error ? err.message : fallback;
  return NextResponse.json({ error: message }, { status });
}

/**
 * Wraps an API route handler with authentication.
 * Returns a 401 JSON response if the user is not authenticated.
 *
 * Usage:
 *   export const GET = withAuth(async (req, session) => { ... })
 */
export function withAuth<T extends unknown[]>(
  handler: (session: AppSession, ...args: T) => Promise<NextResponse>,
) {
  return async (...args: T): Promise<NextResponse> => {
    const session = await getAppSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return handler(session, ...args);
  };
}

/**
 * Wraps an API route handler with permission check.
 * Returns 401 if not authenticated, 403 if insufficient permission.
 *
 * Usage:
 *   export const POST = withPermission("manage_orders", async (req, session) => { ... })
 */
export function withPermission<T extends unknown[]>(
  permission: Permission,
  handler: (session: AppSession, ...args: T) => Promise<NextResponse>,
) {
  return async (...args: T): Promise<NextResponse> => {
    const session = await getAppSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!hasPermission(session.selectedRole.role, permission)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return handler(session, ...args);
  };
}
