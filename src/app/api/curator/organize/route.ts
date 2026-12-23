import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import { organizeTaxonomy } from "@/lib/curator";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** POST /api/curator/organize — audit and refine spaces, categories, and posts. */
export async function POST(request: NextRequest) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canManageRooms) {
    return errorJson(403, "forbidden", VIEW_ONLY_MESSAGE);
  }
  await ensurePgHydrated();

  let body: Record<string, unknown> | null = null;
  const raw = await request.text();
  if (raw.trim()) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      } else {
        return errorJson(400, "invalid_body", "Expected a JSON object.");
      }
    } catch {
      return errorJson(400, "invalid_body", "Expected a JSON object.");
    }
  }

  const apply = body?.apply === true;

  try {
    const result = await organizeTaxonomy({ apply });
    await flushPgWrites();
    return NextResponse.json(result, { status: 200, headers: NO_STORE });
  } catch (error) {
    return errorJson(
      500,
      "organize_failed",
      error instanceof Error ? error.message : "Could not organize taxonomy.",
    );
  }
}
