import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

/**
 * Server-side Supabase client for Server Components, Route Handlers, and
 * Server Actions. Uses @supabase/ssr so the auth session is read from and
 * written to Next.js cookies automatically.
 *
 * Always create a fresh client per request — do not cache this globally.
 */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Called from a Server Component; cookies can't be set here.
            // proxy.ts will refresh sessions so this is safe to ignore.
          }
        },
      },
    },
  );
}

/**
 * Plain supabase-js client with explicit implicit flow.
 *
 * Use this for server-side operations that trigger emails to OTHER users
 * (password reset, magic links). Do NOT use the SSR client for these —
 * @supabase/ssr defaults to flowType:'pkce' and stores the code verifier in
 * the server request context. The target user's browser has no verifier, so
 * exchangeCodeForSession fails and they end up on the error/login page.
 *
 * With implicit flow Supabase encodes the session directly in the URL hash,
 * which the user's browser can call setSession() with regardless of context.
 */
export function createSupabaseImplicitClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: { flowType: "implicit", autoRefreshToken: false, persistSession: false },
    },
  );
}

/**
 * Server-side Supabase client that uses the SERVICE ROLE key.
 * Only use this in trusted server contexts (admin operations, invitations).
 * Never expose the service role key to the browser.
 */
export function createSupabaseServiceClient() {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set.");
  }
  // Service client doesn't need cookie management — it bypasses RLS.
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
