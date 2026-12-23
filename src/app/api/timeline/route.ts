import { NextResponse } from "next/server";

import { NO_STORE } from "@/lib/api-helpers";
import { ensurePgHydrated } from "@/lib/pg";
import { getTimelineEvents } from "@/lib/timeline";

export const dynamic = "force-dynamic";

/** GET /api/timeline — public read of the unified events timeline. */
export async function GET() {
  await ensurePgHydrated();
  const timeline = await getTimelineEvents();
  return NextResponse.json(timeline, { status: 200, headers: NO_STORE });
}
