import { NextResponse } from "next/server";

import { NO_STORE } from "@/lib/api-helpers";
import { getCuratorStatus } from "@/lib/curator";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/curator/status — local agent availability and taxonomy counts. */
export async function GET() {
  const status = await getCuratorStatus();
  return NextResponse.json(status, { status: 200, headers: NO_STORE });
}
