import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
} from "@/lib/api-helpers";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";
import { getEmbeddingModel, reindexAllPagesInQdrant } from "@/lib/qdrant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** POST /api/admin/reindex — re-embed and re-upsert every wiki page (admin only). */
export async function POST(request: NextRequest) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canManageUsers) {
    return errorJson(403, "forbidden", "Only admins can reindex the wiki.");
  }
  await ensurePgHydrated();

  try {
    const reindexed = await reindexAllPagesInQdrant();
    await flushPgWrites();
    return NextResponse.json(
      { reindexed, embeddingModel: getEmbeddingModel() },
      { status: 200, headers: NO_STORE },
    );
  } catch (error) {
    return errorJson(
      500,
      "reindex_failed",
      error instanceof Error ? error.message : "Could not reindex wiki pages.",
    );
  }
}
