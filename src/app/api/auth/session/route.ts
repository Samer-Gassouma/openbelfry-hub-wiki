import { NextRequest, NextResponse } from "next/server";

import { getBelfryOrigin, isDemoModeEnabled } from "@/lib/config";
import { ensurePgHydrated } from "@/lib/pg";
import {
  canEditWiki,
  canManageRooms,
  canManageUsers,
  getSessionRole,
} from "@/lib/rbac";
import { getUnifiedSession } from "@/lib/unified-auth";
import { getUserByEmail, getUserById } from "@/lib/users";
import type { HubUser } from "@/lib/types";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/auth/session
 *
 * Returns the current dual-auth (Supabase + Belfry OIDC/demo) state,
 * resolved hub role, and permissions.
 */
export async function GET(request: NextRequest) {
  await ensurePgHydrated();
  const session = await getUnifiedSession(request);
  const role = getSessionRole(session);

  let hubUser: HubUser | null = null;
  if (session) {
    if (session.userId) {
      hubUser = await getUserById(session.userId);
    }
    if (!hubUser && session.email) {
      hubUser = await getUserByEmail(session.email);
    }
  }

  const approved = Boolean(session?.approved ?? hubUser?.approved ?? false);
  const authProvider =
    session?.authProvider ?? (session ? (session.mode === "demo" ? "demo" : "belfry_oidc") : null);

  return NextResponse.json(
    {
      authenticated: Boolean(session),
      session: session ?? null,
      role,
      approved,
      canEdit: Boolean(session) && canEditWiki(role),
      canManageRooms: Boolean(session) && canManageRooms(role),
      canManageUsers: Boolean(session) && canManageUsers(role),
      authProvider,
      user: hubUser
        ? {
            id: hubUser.id,
            email: hubUser.email,
            name: hubUser.name,
            avatarUrl: hubUser.avatarUrl,
            authProvider: hubUser.authProvider,
            role: hubUser.role,
            approved: hubUser.approved,
            lastSeenAt: hubUser.lastSeenAt,
            createdAt: hubUser.createdAt,
            updatedAt: hubUser.updatedAt,
          }
        : session
          ? {
              pubkey: session.pubkey,
              npub: session.npub,
              nip05: session.nip05,
              email: session.email,
              member: session.member,
              steward: session.steward,
              hubRole: session.hubRole ?? null,
              authMode: session.mode,
              authProvider,
              approved,
              avatarUrl: session.avatarUrl ?? null,
              profile: session.profile,
            }
          : null,
      belfryOrigin: getBelfryOrigin(),
      demoEnabled: isDemoModeEnabled(),
    },
    { status: 200, headers: NO_STORE },
  );
}
