import { NextRequest, NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";

import {
  createSupabaseServerClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import type { AuthProvider } from "@/lib/types";
import { upsertUserOnLogin } from "@/lib/users";

export const dynamic = "force-dynamic";

function sanitizeNextPath(raw: string | null): string {
  if (!raw) return "/";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/")) return "/";
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return "/";
  return trimmed;
}

function errorRedirect(origin: string, code: string): NextResponse {
  const url = new URL("/login", origin);
  url.searchParams.set("error", code);
  const response = NextResponse.redirect(url, 303);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function providerFor(user: User): AuthProvider {
  const rawProvider = (user.app_metadata as Record<string, unknown> | undefined)?.provider;
  return rawProvider === "google" ? "supabase_google" : "supabase_email";
}

/**
 * GET /api/auth/supabase/callback?code=...
 *
 * Exchanges the Supabase Auth authorization code for a session, upserts the
 * hub user, and redirects to a validated relative `next` path (default "/").
 */
export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  const params = request.nextUrl.searchParams;
  const next = sanitizeNextPath(params.get("next"));

  if (!isSupabaseConfigured()) {
    return errorRedirect(origin, "supabase_not_configured");
  }

  const returnedError = params.get("error");
  if (returnedError) {
    return errorRedirect(origin, "access_denied");
  }

  const code = params.get("code")?.trim();
  if (!code) {
    return errorRedirect(origin, "invalid_request");
  }

  const redirectResponse = NextResponse.redirect(new URL(next, origin), 303);
  redirectResponse.headers.set("Cache-Control", "no-store");

  const supabase = createSupabaseServerClient({
    getAll: () => request.cookies.getAll(),
    setAll: (cookiesToSet, headers) => {
      for (const { name, value, options } of cookiesToSet) {
        redirectResponse.cookies.set(name, value, options);
      }
      for (const [key, value] of Object.entries(headers ?? {})) {
        redirectResponse.headers.set(key, value);
      }
    },
  });
  if (!supabase) {
    return errorRedirect(origin, "supabase_not_configured");
  }

  try {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error || !data.user) {
      console.error("[auth/supabase/callback] exchangeCodeForSession failed:", {
        message: error?.message ?? (data.user ? "missing user" : "unknown error"),
        code: error?.code,
        status: error?.status,
      });
      return errorRedirect(origin, "supabase_callback_failed");
    }
    const user = data.user;
    const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
    const name =
      (typeof metadata.full_name === "string" && metadata.full_name.trim()) ||
      (typeof metadata.name === "string" && metadata.name.trim()) ||
      user.email?.split("@")[0] ||
      "Member";
    const avatarUrl =
      (typeof metadata.avatar_url === "string" && metadata.avatar_url.trim()) ||
      (typeof metadata.picture === "string" && metadata.picture.trim()) ||
      null;

    await upsertUserOnLogin({
      id: user.id,
      email: user.email ?? null,
      name,
      avatarUrl,
      authProvider: providerFor(user),
      defaultRole: "member",
    });
    return redirectResponse;
  } catch (error) {
    console.error(
      "[auth/supabase/callback] callback failed:",
      error instanceof Error ? error.message : String(error),
    );
    return errorRedirect(origin, "supabase_callback_failed");
  }
}
