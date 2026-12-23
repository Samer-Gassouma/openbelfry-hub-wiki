import { NextRequest, NextResponse } from "next/server";

import { errorJson, getUnifiedRequestAuth, NO_STORE } from "@/lib/api-helpers";
import { ensurePgHydrated } from "@/lib/pg";
import { listUsers } from "@/lib/users";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/admin/users — list hub users (admin only). */
export async function GET(request: NextRequest) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canManageUsers) {
    return errorJson(403, "forbidden", "Only admins can manage hub users.");
  }

  await ensurePgHydrated();
  const users = await listUsers();
  return NextResponse.json({ users }, { status: 200, headers: NO_STORE });
}
