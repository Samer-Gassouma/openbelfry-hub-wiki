import { NextRequest, NextResponse } from "next/server";

import { NO_STORE } from "@/lib/api-helpers";
import { listInventory } from "@/lib/inventory";
import { ensurePgHydrated } from "@/lib/pg";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/inventory — public inventory catalog with optional ?q= and ?category= filters. */
export async function GET(request: NextRequest) {
  await ensurePgHydrated();
  const q = request.nextUrl.searchParams.get("q")?.trim() || undefined;
  const category = request.nextUrl.searchParams.get("category")?.trim() || undefined;
  return NextResponse.json(listInventory({ q, category }), {
    status: 200,
    headers: NO_STORE,
  });
}
