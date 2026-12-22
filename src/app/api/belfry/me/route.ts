import { NextRequest, NextResponse } from "next/server";

import { getActiveSession } from "@/lib/active-session";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function isActivePass(state: string): boolean {
  return state.trim().toLowerCase() === "active";
}

/**
 * GET /api/belfry/me
 *
 * Returns the signed-in identity, passes, profile, and discovery metadata.
 * 401 when no valid session cookie is present.
 */
export async function GET(request: NextRequest) {
  const session = getActiveSession(request.cookies);
  if (!session) {
    return NextResponse.json(
      {
        error: "unauthenticated",
        message: "Sign in with Belfry to continue.",
      },
      { status: 401, headers: NO_STORE },
    );
  }

  const activePass =
    session.passes.find((pass) => isActivePass(String(pass.state ?? ""))) ?? null;

  return NextResponse.json(
    {
      authenticated: true,
      mode: session.mode,
      user: {
        pubkey: session.pubkey,
        npub: session.npub,
        nip05: session.nip05,
        member: session.member,
        steward: session.steward,
        email: session.email,
        authMode: session.mode,
      },
      profile: session.profile,
      passes: session.passes,
      activePass,
      passCount: session.passes.length,
      hasBunkerConnection: Boolean(session.bunkerUrl),
      discovery: session.discovery,
      session: {
        issuedAt: session.iat,
        expiresAt: session.exp,
      },
    },
    { status: 200, headers: NO_STORE },
  );
}
