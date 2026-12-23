import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getSupabaseEnv, isSupabaseConfigured } from "./config";

export { getSupabaseEnv, isSupabaseConfigured };

/**
 * Creates a Supabase browser client when the public env vars are configured.
 * Returns null instead of throwing during builds, tests, or local dev without
 * Supabase credentials.
 */
export function createSupabaseBrowserClient(): SupabaseClient | null {
  const env = getSupabaseEnv();
  if (!env) return null;
  try {
    return createBrowserClient(env.url, env.anonKey);
  } catch {
    return null;
  }
}
