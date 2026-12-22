import { NextResponse } from "next/server";

import { getAuthErrorMessage } from "@/lib/auth-errors";
import {
  getBelfryDomain,
  isDemoModeEnabled,
  isSecureAppUrl,
} from "@/lib/config";
import { createDemoSession } from "@/lib/demo-data";
import { getSessionRole, isHubRole } from "@/lib/rbac";
import {
  SESSION_COOKIE_NAME,
  sealSession,
  sessionCookieOptions,
} from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/demo
 *
 * Creates a fully populated demo session when NEXT_PUBLIC_BELFRY_DEMO_MODE=true.
 * Returns 403 when demo mode is disabled.
 */
export function POST(request?: Request): Promise<NextResponse>;
export function POST(request: Request): Promise<NextResponse>;
export async function POST(request?: Request): Promise<NextResponse> {
  let requestedRole: unknown;

  if (request) {
    try {
      const body = (await request.json()) as Record<string, unknown> | null;
      requestedRole = body && typeof body === "object" ? body.role : undefined;
    } catch {
      requestedRole = undefined;
    }
  }

  if (!isDemoModeEnabled()) {
    return NextResponse.json(
      {
        error: "demo_disabled",
        message: getAuthErrorMessage("demo_disabled"),
      },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (requestedRole !== undefined && !isHubRole(requestedRole)) {
    return NextResponse.json(
      {
        error: "invalid_role",
        message: "role must be one of: viewer, member, host, admin.",
      },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const demo = createDemoSession(getBelfryDomain());
    const session = requestedRole !== undefined ? { ...demo, hubRole: requestedRole } : demo;
    const sealed = sealSession(session);
    const effectiveRole = getSessionRole({ ...session, v: 1, iat: 0, exp: 0 });
    const response = NextResponse.json(
      {
        ok: true,
        mode: "demo",
        user: {
          pubkey: session.pubkey,
          npub: session.npub,
          nip05: session.nip05,
          member: session.member,
          steward: session.steward,
          hubRole: session.hubRole ?? null,
          role: effectiveRole,
        },
        discovery: {
          name: session.discovery.name,
          domain: session.discovery.domain,
          apiBase: session.discovery.api.base,
        },
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
    response.cookies.set(
      SESSION_COOKIE_NAME,
      sealed,
      sessionCookieOptions(isSecureAppUrl()),
    );
    return response;
  } catch {
    return NextResponse.json(
      {
        error: "config_error",
        message: getAuthErrorMessage("config_error"),
      },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
