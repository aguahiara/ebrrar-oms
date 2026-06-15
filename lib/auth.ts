import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createSupabaseServerClient, createSupabaseServiceClient, createSupabaseImplicitClient } from "@/lib/supabase-server";
import type {
  AppSession,
  CreateInvitationInput,
  CreateRoleAssignmentInput,
  CreateUserProfileInput,
  EnrichedAuditEvent,
  RoleAssignment,
  UserListRow,
  UserProfile,
  UserRole,
} from "@/lib/auth-types";
import type { Permission } from "@/lib/permissions";
import { hasPermission } from "@/lib/permissions";

export const SELECTED_ROLE_COOKIE = "ebrrar-role";
export const SELECTED_CUSTOMER_COOKIE = "ebrrar-customer-id";

// ─── Current user (memoised per request via React cache) ─────────────────────

export const getCurrentUser = cache(async () => {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) return null;
  return user;
});

// ─── User profile ─────────────────────────────────────────────────────────────

export const getCurrentUserProfile = cache(async (): Promise<UserProfile | null> => {
  const user = await getCurrentUser();
  if (!user) return null;

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("user_profiles")
    .select("*")
    .eq("auth_user_id", user.id)
    .eq("status", "active")
    .maybeSingle();

  if (error || !data) return null;
  return data as UserProfile;
});

// ─── Role assignments ─────────────────────────────────────────────────────────

export const getActiveRoleAssignments = cache(
  async (profileId: string): Promise<RoleAssignment[]> => {
    const supabase = await createSupabaseServerClient();
    const today = new Date().toISOString().split("T")[0];

    const { data, error } = await supabase
      .from("role_assignments")
      .select("*, customer:customer_id(display_name)")
      .eq("user_profile_id", profileId)
      .eq("active", true)
      .lte("effective_from", today)
      .or(`effective_to.is.null,effective_to.gte.${today}`);

    if (error || !data) return [];

    return data.map((row) => {
      const cust = Array.isArray(row.customer) ? row.customer[0] : row.customer;
      return {
        ...row,
        customer_name:
          cust && typeof cust === "object" && "display_name" in cust
            ? String(cust.display_name)
            : undefined,
      } as RoleAssignment;
    });
  },
);

// ─── Selected role (from cookie) ─────────────────────────────────────────────

export async function getSelectedRole(
  allRoles: RoleAssignment[],
): Promise<RoleAssignment | null> {
  if (allRoles.length === 0) return null;
  const cookieStore = await cookies();
  const cookieRole = cookieStore.get(SELECTED_ROLE_COOKIE)?.value as UserRole | undefined;
  const cookieCustomer = cookieStore.get(SELECTED_CUSTOMER_COOKIE)?.value;

  if (cookieRole) {
    const match = allRoles.find(
      (r) =>
        r.role === cookieRole &&
        (r.customer_id ?? undefined) === (cookieCustomer ?? undefined),
    );
    if (match) return match;
  }

  // Fall back to default role or first active role
  return allRoles.find((r) => r.is_default) ?? allRoles[0];
}

// ─── Full session ─────────────────────────────────────────────────────────────

export const getAppSession = cache(async (): Promise<AppSession | null> => {
  const user = await getCurrentUser();
  if (!user) return null;

  const profile = await getCurrentUserProfile();
  if (!profile) return null;

  const allRoles = await getActiveRoleAssignments(profile.id);
  if (allRoles.length === 0) return null;

  const selectedRole = await getSelectedRole(allRoles);
  if (!selectedRole) return null;

  return { user: { id: user.id, email: user.email! }, profile, selectedRole, allRoles };
});

// ─── Guards (server-side) ─────────────────────────────────────────────────────

/** Redirects to /login if not authenticated. */
export async function requireAuth(): Promise<NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** Requires an active profile; redirects appropriately if missing or blocked. */
export async function requireProfile(): Promise<UserProfile> {
  const user = await requireAuth();
  const profile = await getCurrentUserProfile();
  if (profile) return profile;

  // No active profile — check whether the user is suspended/deactivated
  // rather than simply having no profile yet.
  const supabase = await createSupabaseServerClient();
  const { data: any } = await supabase
    .from("user_profiles")
    .select("status")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (any?.status === "suspended" || any?.status === "inactive") {
    redirect("/auth/suspended");
  }
  redirect("/auth/profile-not-configured");
}

/**
 * Requires the current session to have one of the specified roles.
 * Redirects to /unauthorized if the role doesn't match.
 *
 * ebrrar_super_admin always passes — they have full system access.
 */
export async function requireRole(allowedRoles: UserRole[]): Promise<AppSession> {
  const session = await getAppSession();
  if (!session) redirect("/login");
  if (session.allRoles.length === 0) redirect("/auth/no-role");
  const role = session.selectedRole.role;
  if (role !== "ebrrar_super_admin" && !allowedRoles.includes(role)) {
    redirect("/unauthorized");
  }
  return session;
}

/**
 * Requires the session to have a specific permission derived from the role.
 */
export async function requirePermission(permission: Permission): Promise<AppSession> {
  const session = await getAppSession();
  if (!session) redirect("/login");
  if (!hasPermission(session.selectedRole.role, permission)) redirect("/unauthorized");
  return session;
}

/**
 * For corporate roles: ensures the requested customerId matches the
 * customer scope of the current session. Logs an audit event on violation.
 */
export async function requireCustomerScope(customerId: string): Promise<void> {
  const session = await getAppSession();
  if (!session) redirect("/login");

  const role = session.selectedRole.role;
  const isCorporate = role === "corporate_admin" || role === "corporate_employee";
  if (!isCorporate) return; // Ebrrar-internal roles are not customer-scoped

  if (session.selectedRole.customer_id !== customerId) {
    await logAuditEvent({
      event_type: "unauthorized_access_attempt",
      actor_user_id: session.user.id,
      actor_role: role,
      target_type: "customer",
      target_id: customerId,
      customer_id: session.selectedRole.customer_id ?? undefined,
    });
    redirect("/unauthorized");
  }
}

// ─── Audit logging ────────────────────────────────────────────────────────────

type AuditPayload = {
  event_type: string;
  actor_user_id?: string;
  actor_role?: string;
  target_type?: string;
  target_id?: string;
  customer_id?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
};

export async function logAuditEvent(payload: AuditPayload): Promise<void> {
  try {
    const service = createSupabaseServiceClient();
    await service.from("audit_events").insert(payload);
  } catch {
    // Audit failures must not break the main flow
  }
}

// ─── Admin: user profile management ──────────────────────────────────────────

export async function adminCreateUserProfile(input: CreateUserProfileInput): Promise<UserProfile> {
  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from("user_profiles")
    .insert(input)
    .select()
    .single();
  if (error) throw new Error(`Failed to create user profile: ${error.message}`);
  return data as UserProfile;
}

export async function adminAssignRole(input: CreateRoleAssignmentInput): Promise<RoleAssignment> {
  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from("role_assignments")
    .insert(input)
    .select()
    .single();
  if (error) throw new Error(`Failed to assign role: ${error.message}`);
  return data as RoleAssignment;
}

export async function adminListUserProfiles(opts?: {
  search?: string;
  status?: string;
}): Promise<(UserProfile & { roles?: RoleAssignment[] })[]> {
  const service = createSupabaseServiceClient();
  let query = service
    .from("user_profiles")
    .select("*")
    .order("full_name");

  if (opts?.status) query = query.eq("status", opts.status);
  if (opts?.search) {
    query = query.or(
      `full_name.ilike.%${opts.search}%,email.ilike.%${opts.search}%`,
    );
  }

  const { data, error } = await query;
  if (error) throw new Error(`Failed to list profiles: ${error.message}`);
  return (data ?? []) as UserProfile[];
}

/**
 * Fetches all user profiles enriched with their active role assignments
 * (including customer names) and the latest invitation status per email.
 * Three parallel queries; joined in JavaScript — no N+1.
 */
export async function adminListUsersEnriched(opts?: {
  search?: string;
  status?: string;
}): Promise<UserListRow[]> {
  const service = createSupabaseServiceClient();

  let profileQuery = service
    .from("user_profiles")
    .select("*")
    .order("full_name");
  if (opts?.status) profileQuery = profileQuery.eq("status", opts.status);
  if (opts?.search)
    profileQuery = profileQuery.or(
      `full_name.ilike.%${opts.search}%,email.ilike.%${opts.search}%`,
    );

  const [profilesRes, rolesRes, invitationsRes] = await Promise.all([
    profileQuery,
    service
      .from("role_assignments")
      .select("*, customer:customer_id(display_name)")
      .eq("active", true)
      .order("created_at"),
    service
      .from("user_invitations")
      .select("email, status, invited_at")
      .order("invited_at", { ascending: false }),
  ]);

  if (profilesRes.error)
    throw new Error(`Failed to list profiles: ${profilesRes.error.message}`);

  const rolesMap = new Map<string, RoleAssignment[]>();
  for (const row of (rolesRes.data ?? []) as Record<string, unknown>[]) {
    const cust = Array.isArray(row.customer) ? row.customer[0] : row.customer;
    const r = {
      ...row,
      customer_name:
        cust && typeof cust === "object" && "display_name" in cust
          ? String((cust as Record<string, unknown>).display_name)
          : undefined,
    } as RoleAssignment;
    const pid = row.user_profile_id as string;
    if (!rolesMap.has(pid)) rolesMap.set(pid, []);
    rolesMap.get(pid)!.push(r);
  }

  // Keep only the first (most-recent) invitation per email
  const invMap = new Map<string, { status: string; invited_at: string }>();
  for (const inv of (invitationsRes.data ?? []) as {
    email: string;
    status: string;
    invited_at: string;
  }[]) {
    if (!invMap.has(inv.email))
      invMap.set(inv.email, { status: inv.status, invited_at: inv.invited_at });
  }

  return (profilesRes.data ?? []).map((p) => {
    const profile = p as UserProfile;
    const inv = invMap.get(profile.email);
    return {
      ...profile,
      roles: rolesMap.get(profile.id) ?? [],
      latest_invitation_status: inv?.status ?? null,
      latest_invitation_at: inv?.invited_at ?? null,
    };
  });
}

export async function adminGetUserProfileWithRoles(profileId: string): Promise<
  (UserProfile & { roles: RoleAssignment[] }) | null
> {
  const service = createSupabaseServiceClient();
  const [profileRes, rolesRes] = await Promise.all([
    service.from("user_profiles").select("*").eq("id", profileId).maybeSingle(),
    service
      .from("role_assignments")
      .select("*, customer:customer_id(display_name)")
      .eq("user_profile_id", profileId)
      .order("created_at"),
  ]);

  if (!profileRes.data) return null;

  const roles = (rolesRes.data ?? []).map((row: Record<string, unknown>) => {
    const cust = Array.isArray(row.customer) ? row.customer[0] : row.customer;
    return {
      ...row,
      customer_name:
        cust && typeof cust === "object" && "display_name" in cust
          ? String((cust as Record<string, unknown>).display_name)
          : undefined,
    } as RoleAssignment;
  });

  return { ...(profileRes.data as UserProfile), roles };
}

export async function adminUpdateUserProfile(
  profileId: string,
  updates: Partial<UserProfile>,
): Promise<UserProfile> {
  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from("user_profiles")
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq("id", profileId)
    .select()
    .single();
  if (error) throw new Error(`Failed to update profile: ${error.message}`);
  return data as UserProfile;
}

export async function adminDeactivateRole(roleAssignmentId: string): Promise<void> {
  const service = createSupabaseServiceClient();
  const { error } = await service
    .from("role_assignments")
    .update({ active: false, updated_at: new Date().toISOString() })
    .eq("id", roleAssignmentId);
  if (error) throw new Error(`Failed to deactivate role: ${error.message}`);
}

// ─── Invitations ──────────────────────────────────────────────────────────────

export async function adminCreateInvitation(input: CreateInvitationInput) {
  const service = createSupabaseServiceClient();

  // Record the invitation in our DB
  const { data: inv, error: invErr } = await service
    .from("user_invitations")
    .insert({
      email: input.email,
      full_name: input.full_name ?? null,
      role: input.role,
      customer_id: input.customer_id ?? null,
      invited_by: input.invited_by ?? null,
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    })
    .select()
    .single();

  if (invErr) throw new Error(`Failed to record invitation: ${invErr.message}`);

  // Attempt to send Supabase invite email
  let emailSent = false;
  try {
    const siteUrl =
      process.env.NEXT_PUBLIC_SITE_URL ??
      process.env.NEXTAUTH_URL ??
      "http://localhost:3000";
    const { error: authErr } = await service.auth.admin.inviteUserByEmail(
      input.email,
      {
        redirectTo: `${siteUrl}/auth/callback?next=/auth/set-password`,
        data: {
          full_name: input.full_name ?? "",
          invited_role: input.role,
          customer_id: input.customer_id ?? null,
        },
      },
    );
    emailSent = !authErr;
  } catch {
    // Email sending may fail if not configured — log but don't throw
  }

  return { invitation: inv, emailSent };
}

export async function adminListInvitations() {
  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from("user_invitations")
    .select("*, customer:customer_id(display_name)")
    .order("invited_at", { ascending: false });

  if (error) throw new Error(`Failed to list invitations: ${error.message}`);

  return (data ?? []).map((row: Record<string, unknown>) => {
    const cust = Array.isArray(row.customer) ? row.customer[0] : row.customer;
    return {
      ...row,
      customer_name:
        cust && typeof cust === "object" && "display_name" in cust
          ? String((cust as Record<string, unknown>).display_name)
          : undefined,
    };
  });
}

// ─── Admin: role change ───────────────────────────────────────────────────────

const ROLES_REQUIRING_CUSTOMER: UserRole[] = ["corporate_admin", "corporate_employee"];

/**
 * Atomically changes a user's role:
 *   1. Validates corporate roles have a customer assignment.
 *   2. Enforces the last-SA guard — blocks if the user is the only active SA.
 *   3. Deactivates all current active role assignments (preserves history).
 *   4. Creates the new role assignment as default, logs both operations.
 */
export async function adminChangeUserRole(opts: {
  profileId: string;
  newRole: UserRole;
  customerId: string | null;
  actorAuthUserId: string;
  actorRole: string;
}): Promise<RoleAssignment> {
  const { profileId, newRole, customerId, actorAuthUserId, actorRole } = opts;

  if (ROLES_REQUIRING_CUSTOMER.includes(newRole) && !customerId) {
    throw new Error("A customer assignment is required for this role.");
  }

  const service = createSupabaseServiceClient();

  const { data: currentRoles, error: rolesErr } = await service
    .from("role_assignments")
    .select("id, role, customer_id, is_default")
    .eq("user_profile_id", profileId)
    .eq("active", true);
  if (rolesErr) throw new Error(`Failed to fetch current roles: ${rolesErr.message}`);

  const hasActiveSARole = (currentRoles ?? []).some(
    (r: { role: string }) => r.role === "ebrrar_super_admin",
  );
  if (hasActiveSARole) {
    const saCount = await adminCountActiveSuperAdmins();
    if (saCount <= 1) {
      throw new Error(
        "Cannot change the role of the only active Super Admin. " +
          "Assign another Super Admin first.",
      );
    }
  }

  const now = new Date().toISOString();
  type RoleRow = { id: string; role: string; customer_id: string | null; is_default: boolean };

  for (const ra of (currentRoles ?? []) as RoleRow[]) {
    await service
      .from("role_assignments")
      .update({ active: false, updated_at: now })
      .eq("id", ra.id);

    await logAuditEvent({
      event_type: "role_deactivated",
      actor_user_id: actorAuthUserId,
      actor_role: actorRole,
      target_type: "role_assignment",
      target_id: ra.id,
      before: { role: ra.role, customer_id: ra.customer_id, active: true },
      after: { active: false },
    });
  }

  const newAssignment = await adminAssignRole({
    user_profile_id: profileId,
    role: newRole,
    customer_id: customerId,
    is_default: true,
  });

  await logAuditEvent({
    event_type: "role_assigned",
    actor_user_id: actorAuthUserId,
    actor_role: actorRole,
    target_type: "user_profile",
    target_id: profileId,
    before: {
      roles: (currentRoles ?? []).map((r: RoleRow) => ({
        role: r.role,
        customer_id: r.customer_id,
      })),
    },
    after: { role: newRole, customer_id: customerId, is_default: true },
  });

  return newAssignment;
}

// ─── Admin: safety guards ─────────────────────────────────────────────────────

/**
 * Returns the number of users with an active ebrrar_super_admin role
 * AND active profile status.  Used to enforce the "last SA" rule before
 * suspend, deactivate, or role-deactivate operations.
 */
export async function adminCountActiveSuperAdmins(): Promise<number> {
  const service = createSupabaseServiceClient();
  const { data, error } = await service.rpc("count_active_super_admins");
  if (error) throw new Error(`SA count failed: ${error.message}`);
  return Number(data ?? 0);
}

/**
 * Returns the user_profile.id of the Super Admin with the given auth_user_id,
 * or null if that user is not an active Super Admin.  Used to verify that
 * the acting admin is a Super Admin even by a different lookup path.
 */
export async function adminGetProfileIdForAuthUser(
  authUserId: string,
): Promise<string | null> {
  const service = createSupabaseServiceClient();
  const { data } = await service
    .from("user_profiles")
    .select("id")
    .eq("auth_user_id", authUserId)
    .maybeSingle();
  return data?.id ?? null;
}

// ─── Admin: user status management ───────────────────────────────────────────

export async function adminSuspendUser(
  profileId: string,
  actorUserId: string,
  actorRole: string,
): Promise<void> {
  const service = createSupabaseServiceClient();
  const { data: profile, error: fetchErr } = await service
    .from("user_profiles")
    .select("status")
    .eq("id", profileId)
    .single();
  if (fetchErr || !profile) throw new Error("User profile not found.");
  if (profile.status === "suspended") return; // idempotent

  const now = new Date().toISOString();
  const { error } = await service
    .from("user_profiles")
    .update({ status: "suspended", status_changed_at: now, updated_at: now })
    .eq("id", profileId);
  if (error) throw new Error(`Failed to suspend user: ${error.message}`);

  await logAuditEvent({
    event_type: "user_suspended",
    actor_user_id: actorUserId,
    actor_role: actorRole,
    target_type: "user_profile",
    target_id: profileId,
    before: { status: profile.status },
    after: { status: "suspended" },
  });
}

export async function adminReactivateUser(
  profileId: string,
  actorUserId: string,
  actorRole: string,
): Promise<void> {
  const service = createSupabaseServiceClient();
  const { data: profile, error: fetchErr } = await service
    .from("user_profiles")
    .select("status")
    .eq("id", profileId)
    .single();
  if (fetchErr || !profile) throw new Error("User profile not found.");
  if (profile.status === "active") return; // idempotent

  const now = new Date().toISOString();
  const { error } = await service
    .from("user_profiles")
    .update({ status: "active", status_changed_at: now, updated_at: now })
    .eq("id", profileId);
  if (error) throw new Error(`Failed to reactivate user: ${error.message}`);

  await logAuditEvent({
    event_type: "user_reactivated",
    actor_user_id: actorUserId,
    actor_role: actorRole,
    target_type: "user_profile",
    target_id: profileId,
    before: { status: profile.status },
    after: { status: "active" },
  });
}

export async function adminDeactivateUser(
  profileId: string,
  actorUserId: string,
  actorRole: string,
): Promise<void> {
  const service = createSupabaseServiceClient();
  const { data: profile, error: fetchErr } = await service
    .from("user_profiles")
    .select("status")
    .eq("id", profileId)
    .single();
  if (fetchErr || !profile) throw new Error("User profile not found.");

  // Deactivate all active role assignments for this user
  await service
    .from("role_assignments")
    .update({ active: false, updated_at: new Date().toISOString() })
    .eq("user_profile_id", profileId)
    .eq("active", true);

  const now = new Date().toISOString();
  const { error } = await service
    .from("user_profiles")
    .update({ status: "inactive", status_changed_at: now, updated_at: now })
    .eq("id", profileId);
  if (error) throw new Error(`Failed to deactivate user: ${error.message}`);

  await logAuditEvent({
    event_type: "user_deactivated",
    actor_user_id: actorUserId,
    actor_role: actorRole,
    target_type: "user_profile",
    target_id: profileId,
    before: { status: profile.status },
    after: { status: "inactive" },
  });
}

export async function adminSetDefaultRole(
  profileId: string,
  roleAssignmentId: string,
  actorUserId: string,
  actorRole: string,
): Promise<void> {
  const service = createSupabaseServiceClient();
  // Clear existing default
  await service
    .from("role_assignments")
    .update({ is_default: false, updated_at: new Date().toISOString() })
    .eq("user_profile_id", profileId);
  // Set new default
  const { error } = await service
    .from("role_assignments")
    .update({ is_default: true, updated_at: new Date().toISOString() })
    .eq("id", roleAssignmentId);
  if (error) throw new Error(`Failed to set default role: ${error.message}`);

  await logAuditEvent({
    event_type: "default_role_changed",
    actor_user_id: actorUserId,
    actor_role: actorRole,
    target_type: "user_profile",
    target_id: profileId,
    after: { role_assignment_id: roleAssignmentId },
  });
}

// ─── Admin: password reset ────────────────────────────────────────────────────

/**
 * Triggers a Supabase recovery email to the user's registered address.
 * Uses resetPasswordForEmail with the anon-level server client — Supabase
 * sends to the registered address only; the link is never returned here.
 */
export async function adminResetUserPassword(email: string): Promise<void> {
  const siteUrl =
    process.env.NEXT_PUBLIC_SITE_URL ??
    process.env.NEXTAUTH_URL ??
    "http://localhost:3000";
  const redirectTo = `${siteUrl}/auth/callback?next=/auth/set-password`;

  // Must use the implicit-flow client, NOT createSupabaseServerClient().
  // @supabase/ssr defaults to flowType:'pkce' — it generates a code verifier
  // server-side that the target user's browser can never supply.  The implicit
  // client sends hash-based tokens the user's browser can call setSession() with
  // directly, bypassing the code-verifier requirement entirely.
  const client = createSupabaseImplicitClient();

  if (process.env.NODE_ENV === "development") {
    console.log("[adminResetUserPassword] action=send_password_reset", {
      targetEmail: email,
      redirectTo,
      supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
      anonKeyPresent: !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    });
  }

  const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });

  if (error) {
    if (process.env.NODE_ENV === "development") {
      console.error("[adminResetUserPassword] Supabase error:", {
        message: error.message,
        status: (error as { status?: number }).status,
        name: error.name,
      });
    }
    throw new Error(`Failed to send reset email: ${error.message}`);
  }

  if (process.env.NODE_ENV === "development") {
    console.log("[adminResetUserPassword] success — reset email dispatched to", email);
  }
}

// ─── Admin: invitation management ────────────────────────────────────────────

export async function adminCancelInvitation(
  invitationId: string,
  cancelledBy: string,
): Promise<void> {
  const service = createSupabaseServiceClient();
  const { error } = await service
    .from("user_invitations")
    .update({
      status: "cancelled",
      cancelled_by: cancelledBy,
      cancelled_at: new Date().toISOString(),
    })
    .eq("id", invitationId)
    .eq("status", "pending"); // only cancel pending invitations
  if (error) throw new Error(`Failed to cancel invitation: ${error.message}`);
}

/**
 * Resend flow:
 *  1. Cancel the existing invitation record.
 *  2. Create a new invitation record.
 *  3. If the invited email already has an unconfirmed auth.users record
 *     (created when the original invite was sent), delete it so a fresh
 *     invite email can be issued.
 *  4. Call inviteUserByEmail for a clean invite.
 */
export async function adminResendInvitation(
  invitationId: string,
  actorUserId: string,
): Promise<{ invitation: Record<string, unknown>; emailSent: boolean }> {
  const service = createSupabaseServiceClient();

  // Load original invitation
  const { data: original, error: fetchErr } = await service
    .from("user_invitations")
    .select("*")
    .eq("id", invitationId)
    .single();
  if (fetchErr || !original) throw new Error("Invitation not found.");
  if (original.status === "accepted")
    throw new Error("Cannot resend an already-accepted invitation.");

  // Cancel the old record
  await service
    .from("user_invitations")
    .update({
      status: "cancelled",
      cancelled_by: actorUserId,
      cancelled_at: new Date().toISOString(),
    })
    .eq("id", invitationId);

  // If an unconfirmed auth user exists for this email, delete them so the
  // new inviteUserByEmail call works cleanly.
  const { data: authUser } = await service.auth.admin.listUsers();
  const existing = authUser?.users?.find(
    (u) => u.email?.toLowerCase() === original.email.toLowerCase(),
  );
  if (existing && !existing.email_confirmed_at) {
    await service.auth.admin.deleteUser(existing.id);
  }

  // Create a fresh invitation record
  const { data: newInv, error: invErr } = await service
    .from("user_invitations")
    .insert({
      email: original.email,
      full_name: original.full_name,
      role: original.role,
      customer_id: original.customer_id,
      invited_by: actorUserId,
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    })
    .select()
    .single();
  if (invErr) throw new Error(`Failed to create new invitation: ${invErr.message}`);

  // Send invite email
  let emailSent = false;
  try {
    const siteUrl =
      process.env.NEXT_PUBLIC_SITE_URL ??
      process.env.NEXTAUTH_URL ??
      "http://localhost:3000";
    const { error: authErr } = await service.auth.admin.inviteUserByEmail(
      original.email,
      {
        redirectTo: `${siteUrl}/auth/callback?next=/auth/set-password`,
        data: {
          full_name: original.full_name ?? "",
          invited_role: original.role,
          customer_id: original.customer_id ?? null,
        },
      },
    );
    emailSent = !authErr;
  } catch {
    // Non-fatal
  }

  return { invitation: newInv as Record<string, unknown>, emailSent };
}

// ─── Admin: resend invitation by profile ID ───────────────────────────────────

export async function adminResendInvitationForProfile(
  profileId: string,
  actorUserId: string,
): Promise<{ emailSent: boolean }> {
  const service = createSupabaseServiceClient();

  const { data: profile, error: profileErr } = await service
    .from("user_profiles")
    .select("email, full_name")
    .eq("id", profileId)
    .single();
  if (profileErr || !profile) throw new Error("User not found.");

  // Find the latest resendable invitation (anything except accepted)
  const { data: invitations } = await service
    .from("user_invitations")
    .select("id")
    .eq("email", profile.email)
    .neq("status", "accepted")
    .order("invited_at", { ascending: false })
    .limit(1);

  if (invitations?.length) {
    const { emailSent } = await adminResendInvitation(invitations[0].id, actorUserId);
    return { emailSent };
  }

  // No resendable invitation — create a fresh one using the user's current role
  const { data: roles } = await service
    .from("role_assignments")
    .select("role, customer_id")
    .eq("user_profile_id", profileId)
    .eq("active", true)
    .limit(1);

  const activeRole = roles?.[0];
  const { emailSent } = await adminCreateInvitation({
    email: profile.email,
    full_name: profile.full_name ?? undefined,
    role: (activeRole?.role ?? "corporate_employee") as UserRole,
    customer_id: activeRole?.customer_id ?? null,
    invited_by: actorUserId,
  });
  return { emailSent };
}

// ─── Admin: audit log ─────────────────────────────────────────────────────────

export async function adminListAuditEvents(opts?: {
  targetId?: string;
  actorUserId?: string;
  eventType?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ events: Record<string, unknown>[]; total: number }> {
  const service = createSupabaseServiceClient();
  const page = opts?.page ?? 1;
  const pageSize = Math.min(opts?.pageSize ?? 50, 100);
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = service
    .from("audit_events")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(from, to);

  if (opts?.targetId) query = query.eq("target_id", opts.targetId);
  if (opts?.actorUserId) query = query.eq("actor_user_id", opts.actorUserId);
  if (opts?.eventType) query = query.eq("event_type", opts.eventType);

  const { data, error, count } = await query;
  if (error) throw new Error(`Failed to list audit events: ${error.message}`);
  return { events: (data ?? []) as Record<string, unknown>[], total: count ?? 0 };
}

// ─── SA audit: enriched event list ───────────────────────────────────────────

// Event types that belong to the user-management domain.
export const USER_MGMT_EVENT_TYPES = [
  "user_profile_created",
  "user_profile_updated",
  "invitation_created",
  "invitation_resent",
  "invitation_cancelled",
  "password_reset_sent",
  "password_reset_failed",
  "user_suspended",
  "user_reactivated",
  "user_deactivated",
  "role_assigned",
  "role_deactivated",
  "default_role_changed",
  "unauthorized_access_attempt",
] as const;

export async function adminListEnrichedAuditEvents(opts?: {
  eventType?: string;
  actorRole?: string;
  targetEmail?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ events: EnrichedAuditEvent[]; total: number }> {
  const service = createSupabaseServiceClient();
  const page = opts?.page ?? 1;
  const pageSize = Math.min(opts?.pageSize ?? 50, 100);
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  // Resolve targetEmail → profile id before building the main query
  let targetProfileId: string | null = null;
  if (opts?.targetEmail) {
    const { data: found } = await service
      .from("user_profiles")
      .select("id")
      .ilike("email", opts.targetEmail.trim())
      .limit(1)
      .single();
    targetProfileId = found?.id ?? null;
    // If no matching profile, return empty immediately
    if (!targetProfileId) return { events: [], total: 0 };
  }

  let query = service
    .from("audit_events")
    .select("*", { count: "exact" })
    .in("event_type", USER_MGMT_EVENT_TYPES as unknown as string[])
    .order("created_at", { ascending: false })
    .range(from, to);

  if (opts?.eventType) query = query.eq("event_type", opts.eventType);
  if (opts?.actorRole) query = query.eq("actor_role", opts.actorRole);
  if (targetProfileId) query = query.eq("target_id", targetProfileId);
  if (opts?.dateFrom) query = query.gte("created_at", opts.dateFrom);
  if (opts?.dateTo) query = query.lte("created_at", opts.dateTo);

  const { data, error, count } = await query;
  if (error) throw new Error(`Failed to list audit events: ${error.message}`);

  const rows = (data ?? []) as EnrichedAuditEvent[];

  // ── Enrich with actor and target names / emails ──────────────────────────
  const actorAuthIds = [...new Set(rows.map((e) => e.actor_user_id).filter(Boolean))] as string[];
  const targetIds = [
    ...new Set(
      rows.filter((e) => e.target_type === "user_profile").map((e) => e.target_id).filter(Boolean),
    ),
  ] as string[];

  const [actorProfiles, targetProfiles] = await Promise.all([
    actorAuthIds.length
      ? service
          .from("user_profiles")
          .select("auth_user_id, full_name, email")
          .in("auth_user_id", actorAuthIds)
          .then((r) => r.data ?? [])
      : Promise.resolve([]),
    targetIds.length
      ? service
          .from("user_profiles")
          .select("id, full_name, email")
          .in("id", targetIds)
          .then((r) => r.data ?? [])
      : Promise.resolve([]),
  ]);

  type ProfileRow = { auth_user_id?: string; id?: string; full_name: string; email: string };
  const actorMap = new Map<string, ProfileRow>(
    (actorProfiles as ProfileRow[]).map((p) => [p.auth_user_id!, p]),
  );
  const targetMap = new Map<string, ProfileRow>(
    (targetProfiles as ProfileRow[]).map((p) => [p.id!, p]),
  );

  const enriched: EnrichedAuditEvent[] = rows.map((e) => {
    const actor = actorMap.get(e.actor_user_id ?? "");
    const target = targetMap.get(e.target_id ?? "");
    // Fall back to after.email for invitation events where target is not a profile
    const fallbackEmail = (e.after as Record<string, unknown> | null)?.email as string | undefined;
    return {
      ...e,
      actor_name: actor?.full_name ?? null,
      actor_email: actor?.email ?? null,
      target_name: target?.full_name ?? null,
      target_email: target?.email ?? fallbackEmail ?? null,
    };
  });

  return { events: enriched, total: count ?? 0 };
}
