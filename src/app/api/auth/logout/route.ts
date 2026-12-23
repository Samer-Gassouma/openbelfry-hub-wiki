import { NextRequest, NextResponse } from "next/server";

import { buildLogoutUrl, fallbackBelfryDiscovery } from "@/lib/belfry-auth";
import { getAppUrl, getBelfryDomain, isSecureAppUrl } from "@/lib/config";
import {
  OAUTH_TX_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  clearCookieOptions,
  readSessionFromCookies,
} from "@/lib/session";
import {
  createSupabaseServerClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import type { BelfrySession } from "@/lib/types";

export const dynamic = "force-dynamic";

function clearAuthCookies(response: NextResponse): NextResponse {
  const secure = isSecureAppUrl();
  response.cookies.set(SESSION_COOKIE_NAME, "", clearCookieOptions(secure));
  response.cookies.set(OAUTH_TX_COOKIE_NAME, "", clearCookieOptions(secure));
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/** Signs out the Supabase Auth session when configured, writing any cookies onto response. */
async function signOutSupabase(request: NextRequest, response: NextResponse): Promise<void> {
  if (!isSupabaseConfigured()) return;
  try {
    const supabase = createSupabaseServerClient({
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet, headers) => {
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
        for (const [key, value] of Object.entries(headers ?? {})) {
          response.headers.set(key, value);
        }
      },
    });
    if (supabase) {
      await supabase.auth.signOut();
    }
  } catch {
    // Signing out Belfry cookies still proceeds if Supabase is unreachable.
  }
}

/** Builds the Belfry /connect/logout URL without any network request. */
function buildBelfryLogoutTarget(request: NextRequest, session: BelfrySession | null): string | null {
  try {
    const discovery = session?.discovery ?? fallbackBelfryDiscovery(getBelfryDomain());
    let returnTo: string | undefined;
    try {
      returnTo = getAppUrl();
    } catch {
      returnTo = undefined;
    }
    return buildLogoutUrl(discovery, returnTo);
  } catch {
    try {
      const fallback = fallbackBelfryDiscovery(request.nextUrl.hostname);
      return buildLogoutUrl(fallback, undefined);
    } catch {
      return null;
    }
  }
}

/**
 * POST /api/auth/logout
 *
 * Signs out Supabase Auth (when configured) and clears the local Belfry
 * session and OAuth transaction cookies.
 */
export async function POST(request: NextRequest) {
  const session = readSessionFromCookies(request.cookies);
  const logoutUrl = buildBelfryLogoutTarget(request, session);

  const response = NextResponse.json(
    { ok: true, logoutUrl },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
  await signOutSupabase(request, response);
  return clearAuthCookies(response);
}

/**
 * GET /api/auth/logout
 *
 * Clears local auth cookies and redirects.
 * - ?redirect=belfry -> 303 to https://belfry.<domain>/connect/logout?return_to=<app_url>
 * - otherwise       -> 303 to /?signed_out=1
 */
export async function GET(request: NextRequest) {
  const session = readSessionFromCookies(request.cookies);
  const redirect = request.nextUrl.searchParams.get("redirect");
  const wantsBelfry = redirect === "belfry" || redirect === "1" || redirect === "true";

  let target: string;
  if (wantsBelfry) {
    target =
      buildBelfryLogoutTarget(request, session) ??
      new URL("/?signed_out=1", request.nextUrl.origin).toString();
  } else {
    const url = new URL("/", request.nextUrl.origin);
    url.searchParams.set("signed_out", "1");
    target = url.toString();
  }

  const response = NextResponse.redirect(target, 303);
  await signOutSupabase(request, response);
  return clearAuthCookies(response);
}
