import { NextRequest, NextResponse } from "next/server";

import { errorJson, getRequestAuth, NO_STORE } from "@/lib/api-helpers";
import { getPostJob, serializePostJob } from "@/lib/post-jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** GET /api/posts/jobs/[id] — fetch one background post job. */
export async function GET(request: NextRequest, context: RouteContext) {
  const auth = getRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canEdit) {
    return errorJson(
      403,
      "forbidden",
      "Only members, hosts, and admins can view post jobs.",
    );
  }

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
