import { NextResponse } from "next/server";

import { NO_STORE } from "@/lib/api-helpers";
import { listCategories } from "@/lib/curator";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/categories — list curated categories. */
export async function GET() {
  return NextResponse.json({ categories: listCategories() }, { status: 200, headers: NO_STORE });
}
