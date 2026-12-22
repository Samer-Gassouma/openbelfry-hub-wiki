import { NextRequest, NextResponse } from "next/server";

import { getActiveSession } from "@/lib/active-session";
import { getBelfryOrigin, isDemoModeEnabled } from "@/lib/config";
import { canEditWiki, canManageRooms, getSessionRole } from "@/lib/rbac";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/auth/session
 *
 * Returns the current authentication state and resolved hub role/permissions.
 */
export async function GET(request: NextRequest) {
  const session = getActiveSession(request.cookies);
  const role = getSessionRole(session);

  return NextResponse.json(
    {
      authenticated: Boolean(session),
      role,
      canEdit: canEditWiki(role),
      canManageRooms: canManageRooms(role),
      user: session
        ? {
            pubkey: session.pubkey,
            npub: session.npub,
            nip05: session.nip05,
            email: session.email,
            member: session.member,
            steward: session.steward,
            hubRole: session.hubRole ?? null,
            authMode: session.mode,
            profile: session.profile,
          }
        : null,
      belfryOrigin: getBelfryOrigin(),
      demoEnabled: isDemoModeEnabled(),
    },
    { status: 200, headers: NO_STORE },
  );
}
