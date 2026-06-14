import { NextRequest, NextResponse } from "next/server";
import {
  getAppSession,
  adminGetUserProfileWithRoles,
  adminUpdateUserProfile,
  adminChangeUserRole,
  adminSuspendUser,
  adminReactivateUser,
  adminDeactivateUser,
  adminCountActiveSuperAdmins,
  adminGetProfileIdForAuthUser,
  adminResetUserPassword,
  adminResendInvitationForProfile,
  logAuditEvent,
} from "@/lib/auth";
import type { AppSession, UserRole } from "@/lib/auth-types";

interface Params {
  params: Promise<{ id: string }>;
}

async function requireSASession(): Promise<
  { ok: true; session: AppSession } | { ok: false; response: NextResponse }
> {
  const session = await getAppSession();
  if (!session)
    return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (session.selectedRole.role !== "ebrrar_super_admin")
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: Super Admin role required." },
        { status: 403 },
      ),
    };
  return { ok: true, session };
}

// ─── GET /api/super-admin/users/[id] ─────────────────────────────────────────

export async function GET(_req: NextRequest, { params }: Params) {
  const auth = await requireSASession();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const user = await adminGetUserProfileWithRoles(id);
    if (!user) return NextResponse.json({ error: "Not found." }, { status: 404 });
    return NextResponse.json(user);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load user." },
      { status: 500 },
    );
  }
}

// ─── PATCH /api/super-admin/users/[id] — profile fields ──────────────────────

export async function PATCH(request: NextRequest, { params }: Params) {
  const auth = await requireSASession();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const body = await request.json();

    const safe: Record<string, unknown> = { updated_by: auth.session.user.id };
    if ("full_name" in body) safe.full_name = String(body.full_name ?? "").trim() || null;
    if ("phone" in body) safe.phone = body.phone ? String(body.phone).trim() : null;

    if (!safe.full_name) {
      return NextResponse.json({ error: "Full name is required." }, { status: 400 });
    }

    const profile = await adminUpdateUserProfile(id, safe);

    await logAuditEvent({
      event_type: "user_profile_updated",
      actor_user_id: auth.session.user.id,
      actor_role: auth.session.selectedRole.role,
      target_type: "user_profile",
      target_id: id,
      after: { full_name: safe.full_name, phone: safe.phone },
    });

    return NextResponse.json(profile);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update profile." },
      { status: 500 },
    );
  }
}

// ─── POST /api/super-admin/users/[id] — actions ──────────────────────────────

export async function POST(request: NextRequest, { params }: Params) {
  const auth = await requireSASession();
  if (!auth.ok) return auth.response;

  const { id } = await params;
  const actorId = auth.session.user.id;
  const actorRole = auth.session.selectedRole.role;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  // Resolve actor's profile ID once (needed for self-check in status guards)
  async function guardSelfAndLastSA(): Promise<NextResponse | null> {
    const actorProfileId = await adminGetProfileIdForAuthUser(actorId);
    const isSelf = actorProfileId === id;
    const saCount = await adminCountActiveSuperAdmins();
    if (isSelf && saCount <= 1) {
      return NextResponse.json(
        {
          error:
            "You are the only active Super Admin. Assign another Super Admin before modifying your own account.",
        },
        { status: 422 },
      );
    }
    return null;
  }

  try {
    // ── change_role ──────────────────────────────────────────────────────────
    if (body.action === "change_role") {
      const newRole = body.role as UserRole | undefined;
      const customerId = (body.customer_id as string | null | undefined) ?? null;

      if (!newRole) {
        return NextResponse.json({ error: "role is required." }, { status: 400 });
      }

      await adminChangeUserRole({
        profileId: id,
        newRole,
        customerId,
        actorAuthUserId: actorId,
        actorRole,
      });

      return NextResponse.json({ ok: true });
    }

    // ── suspend ──────────────────────────────────────────────────────────────
    if (body.action === "suspend") {
      const guard = await guardSelfAndLastSA();
      if (guard) return guard;
      await adminSuspendUser(id, actorId, actorRole);
      return NextResponse.json({ ok: true });
    }

    // ── reactivate ───────────────────────────────────────────────────────────
    if (body.action === "reactivate") {
      await adminReactivateUser(id, actorId, actorRole);
      return NextResponse.json({ ok: true });
    }

    // ── deactivate ───────────────────────────────────────────────────────────
    if (body.action === "deactivate") {
      const guard = await guardSelfAndLastSA();
      if (guard) return guard;
      await adminDeactivateUser(id, actorId, actorRole);
      return NextResponse.json({ ok: true });
    }

    // ── send_password_reset ──────────────────────────────────────────────────
    if (body.action === "send_password_reset") {
      const user = await adminGetUserProfileWithRoles(id);
      if (!user) return NextResponse.json({ error: "User not found." }, { status: 404 });

      if (process.env.NODE_ENV === "development") {
        console.log("[POST /api/super-admin/users/:id] send_password_reset", {
          profileId: id,
          targetEmail: user.email,
          actorId,
          actorRole,
        });
      }

      try {
        await adminResetUserPassword(user.email);
      } catch (resetErr) {
        const msg = resetErr instanceof Error ? resetErr.message : "Failed to send reset email.";
        if (process.env.NODE_ENV === "development") {
          console.error("[POST /api/super-admin/users/:id] send_password_reset failed:", msg);
        }
        // Audit the failure (non-fatal — don't throw if this fails)
        await logAuditEvent({
          event_type: "password_reset_failed",
          actor_user_id: actorId,
          actor_role: actorRole,
          target_type: "user_profile",
          target_id: id,
          after: { email: user.email, error: msg },
        });
        return NextResponse.json({ error: msg }, { status: 502 });
      }

      // Audit only after confirmed success
      await logAuditEvent({
        event_type: "password_reset_sent",
        actor_user_id: actorId,
        actor_role: actorRole,
        target_type: "user_profile",
        target_id: id,
        after: { email: user.email },
      });

      return NextResponse.json({ ok: true });
    }

    // ── resend_invitation ────────────────────────────────────────────────────
    if (body.action === "resend_invitation") {
      const { emailSent } = await adminResendInvitationForProfile(id, actorId);

      await logAuditEvent({
        event_type: "invitation_resent",
        actor_user_id: actorId,
        actor_role: actorRole,
        target_type: "user_profile",
        target_id: id,
        after: { email_sent: emailSent },
      });

      return NextResponse.json({ ok: true, emailSent });
    }

    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Action failed." },
      { status: 500 },
    );
  }
}
