import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";
import { getPostJob, resetPostJobForRetry, serializePostJob } from "@/lib/post-jobs";
import { enqueueVideoPostJob, enqueueVoicePostJob } from "@/lib/smart-post";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** POST /api/posts/jobs/[id]/retry — reset and re-run a background post job. */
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
  const existing = getPostJob(id);
  if (!existing) {
    return errorJson(404, "not_found", `Post job "${id}" was not found.`);
  }

  const job = resetPostJobForRetry(id);
  if (!job) {
    return errorJson(404, "not_found", `Post job "${id}" was not found.`);
  }

  await flushPgWrites();
  const response = NextResponse.json(
    { job: serializePostJob(job) },
    { status: 202, headers: NO_STORE },
  );
  if (job.mode === "video") {
    enqueueVideoPostJob(job.id);
  } else {
    enqueueVoicePostJob(job.id);
  }
  return response;
}
