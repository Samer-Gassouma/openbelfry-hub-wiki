import { NextRequest, NextResponse } from "next/server";

import { errorJson, NO_STORE } from "@/lib/api-helpers";
import { getPostJob, serializePostJob } from "@/lib/post-jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/posts/jobs/[id] — fetch one background post job. */
export async function GET(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const job = getPostJob(id);
  if (!job) {
    return errorJson(404, "not_found", `Post job "${id}" was not found.`);
  }
  return NextResponse.json(
    { job: serializePostJob(job) },
    { status: 200, headers: NO_STORE },
  );
}
