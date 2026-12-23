import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";
import { markPostJobSeen, serializePostJob } from "@/lib/post-jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/posts/jobs/[id]/seen — mark a background post job as seen. */
export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canEdit) {
    return errorJson(403, "forbidden", VIEW_ONLY_MESSAGE);
  }
  await ensurePgHydrated();

  const { id } = await context.params;
  const job = markPostJobSeen(id);
  if (!job) {
    return errorJson(404, "not_found", `Post job "${id}" was not found.`);
  }
  await flushPgWrites();
  return NextResponse.json(
    { job: serializePostJob(job) },
    { status: 200, headers: NO_STORE },
  );
}
