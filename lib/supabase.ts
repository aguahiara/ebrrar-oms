import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * SERVER-ONLY data-access client for corporate/operational tables.
 *
 * This module authenticates as the SERVICE ROLE (trusted, RLS-exempt), NOT the
 * public anon key. It is imported only by server-side modules (lib/*.ts used by
 * permission-guarded API routes and Server Components) — never by a client
 * component, and the `server-only` guard enforces that at build time. The
 * browser never queries tables directly; every browser table access goes
 * through the app's permission-guarded API routes.
 *
 * History: this singleton previously used NEXT_PUBLIC_SUPABASE_ANON_KEY. Because
 * the anon key is public, granting `anon` the DML these server modules need also
 * exposed corporate tables to unauthenticated browsers via PostgREST. It now
 * uses the service role instead, and migration 044 revokes the anon grants. See
 * lib/supabase-client.ts for the browser (authenticated) client and
 * lib/supabase-server.ts for the SSR cookie client used for auth/session.
 */
function getServiceEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error(
      "Missing Supabase server environment variables. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
    );
  }
  return { url, serviceKey };
}

export function createSupabaseClient(): SupabaseClient {
  const { url, serviceKey } = getServiceEnv();
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export const supabase = createSupabaseClient();
