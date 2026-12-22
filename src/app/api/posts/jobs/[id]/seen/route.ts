import { NextRequest, NextResponse } from "next/server";

import { errorJson, NO_STORE } from "@/lib/api-helpers";
import { markPostJobSeen, serializePostJob } from "@/lib/post-jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/posts/jobs/[id]/seen — mark a background post job as seen. */
export async function POST(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const job = markPostJobSeen(id);
  if (!job) {
    return errorJson(404, "not_found", `Post job "${id}" was not found.`);
  }
  return NextResponse.json(
    { job: serializePostJob(job) },
    { status: 200, headers: NO_STORE },
  );
}
