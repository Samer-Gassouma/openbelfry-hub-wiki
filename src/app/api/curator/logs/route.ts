import { NextRequest, NextResponse } from "next/server";

import { NO_STORE } from "@/lib/api-helpers";
import { listCuratorLogs } from "@/lib/curator";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/curator/logs — recent curator mutations. */
export async function GET(request: NextRequest) {
  const limitParam = request.nextUrl.searchParams.get("limit");
  const parsed = limitParam ? Number.parseInt(limitParam, 10) : 100;
  const limit = Number.isFinite(parsed) ? parsed : 100;
  return NextResponse.json({ logs: listCuratorLogs(limit) }, { status: 200, headers: NO_STORE });
}
