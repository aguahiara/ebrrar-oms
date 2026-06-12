-- 028: Phase 1 — User status model improvements
-- Adds a CHECK constraint on user_profiles.status, a status_changed_at column
-- for auditing status transitions, and the count_active_super_admins() RPC
-- that enforces the "last active Super Admin cannot be removed" safety rule.
--
-- Apply to Dev first via: npx supabase db push
-- Then review and apply to Production separately.

-- ── 1. CHECK constraint on user_profiles.status ───────────────────────────────
-- Enforces the four allowed status values at the DB level.
-- Uses a named constraint so it can be dropped precisely if ever needed.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'user_profiles_status_check'
      AND conrelid = 'public.user_profiles'::regclass
  ) THEN
    ALTER TABLE public.user_profiles
      ADD CONSTRAINT user_profiles_status_check
      CHECK (status IN ('active', 'inactive', 'invited', 'suspended'));
  END IF;
END;
$$;


-- ── 2. status_changed_at column ──────────────────────────────────────────────
-- Records the timestamp of the most recent status transition.
-- Written by adminSuspendUser / adminReactivateUser / adminDeactivateUser.

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS status_changed_at timestamptz;


-- ── 3. count_active_super_admins() ───────────────────────────────────────────
-- Returns the number of users with an active ebrrar_super_admin role assignment
-- AND an active profile status.  Used by API routes to enforce:
--   "at least one active Super Admin must always remain."
-- STABLE (read-only, repeatable within transaction).

CREATE OR REPLACE FUNCTION public.count_active_super_admins()
RETURNS INT
LANGUAGE sql
SECURITY DEFINER SET search_path = public
STABLE
AS $$
  SELECT COUNT(*)::INT
  FROM   public.role_assignments ra
  JOIN   public.user_profiles    up ON up.id = ra.user_profile_id
  WHERE  ra.role   = 'ebrrar_super_admin'
    AND  ra.active = TRUE
    AND  up.status = 'active';
$$;

COMMENT ON FUNCTION public.count_active_super_admins() IS
  'Returns the count of active ebrrar_super_admin users. '
  'Called by admin API routes before suspend/deactivate to enforce the '
  '"last active Super Admin cannot be removed" safety rule.';
