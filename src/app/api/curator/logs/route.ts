import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import { listCuratorLogs } from "@/lib/curator";
import { ensurePgHydrated } from "@/lib/pg";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/curator/logs — recent curator mutations. */
export async function GET(request: NextRequest) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canManageRooms) {
    return errorJson(403, "forbidden", VIEW_ONLY_MESSAGE);
  }
  await ensurePgHydrated();

  const limitParam = request.nextUrl.searchParams.get("limit");
  const parsed = limitParam ? Number.parseInt(limitParam, 10) : 100;
  const limit = Number.isFinite(parsed) ? parsed : 100;
  return NextResponse.json({ logs: listCuratorLogs(limit) }, { status: 200, headers: NO_STORE });
}
