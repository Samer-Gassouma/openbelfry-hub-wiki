import { cookies } from "next/headers";

import { createServerClient } from "@supabase/ssr";
import type { CookieOptions } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getSupabaseEnv, isSupabaseConfigured } from "./config";

export { getSupabaseEnv, isSupabaseConfigured };

export interface SupabaseCookieToSet {
  name: string;
  value: string;
  options: CookieOptions;
}

export interface SupabaseCookieAdapter {
  getAll(): Array<{ name: string; value: string }>;
  setAll(cookies: SupabaseCookieToSet[], headers: Record<string, string>): void;
}

/**
 * Creates a Supabase server client using an explicit cookie adapter. Returns
 * null (never throws) when Supabase env vars are unset.
 */
export function createSupabaseServerClient(
  adapter?: SupabaseCookieAdapter,
): SupabaseClient | null {
  const env = getSupabaseEnv();
  if (!env) return null;
  try {
    return createServerClient(env.url, env.anonKey, {
      cookies: {
        getAll() {
          return adapter ? adapter.getAll() : [];
        },
        setAll(cookiesToSet, headers) {
          if (adapter) adapter.setAll(cookiesToSet, headers);
        },
      },
    });
  } catch {
    return null;
  }
}

/** Builds a read-only cookie adapter from a NextRequest-like object. */
export function requestCookieAdapter(request: {
  cookies: {
    getAll(): Array<{ name: string; value: string }>;
    set?(...args: unknown[]): unknown;
  };
}): SupabaseCookieAdapter {
  return {
    getAll: () => request.cookies.getAll(),
    setAll: () => {
      // Route handlers that need to persist refreshed cookies build their own adapter.
    },
  };
}

/**
 * Creates a Supabase server client bound to Next.js `cookies()`.
 * Safe to call when Supabase is not configured (returns null without touching
 * request scope, which keeps unit tests and local builds happy).
 */
export async function createSupabaseServerClientFromNextCookies(): Promise<SupabaseClient | null> {
  const env = getSupabaseEnv();
  if (!env) return null;
  try {
    const cookieStore = await cookies();
    return createServerClient(env.url, env.anonKey, {
      cookies: {
        getAll() {
          return cookieStore.getAll().map((cookie) => ({
            name: cookie.name,
            value: cookie.value,
          }));
        },
        setAll(cookiesToSet, headers) {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, options);
            }
            for (const [key, value] of Object.entries(headers)) {
              // Best-effort: Next.js cookie stores don't expose response headers here.
              void key;
              void value;
            }
          } catch {
            // Called from a Server Component: middleware refreshes the session instead.
          }
        },
      },
    });
  } catch {
    return null;
  }
}
