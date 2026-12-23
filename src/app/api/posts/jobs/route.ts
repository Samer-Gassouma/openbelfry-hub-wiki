import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import { ensurePgHydrated } from "@/lib/pg";
import { listPostJobs, serializePostJob } from "@/lib/post-jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/posts/jobs — list background post jobs and the unseen count. */
export async function GET(request: NextRequest) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canEdit) {
    return errorJson(403, "forbidden", VIEW_ONLY_MESSAGE);
  }
  await ensurePgHydrated();

  const allJobs = listPostJobs();
  const unseenCount = allJobs.filter((job) => !job.seenAt).length;

  const limitRaw = request.nextUrl.searchParams.get("limit");
  const limit = limitRaw ? Number(limitRaw) : Number.NaN;
  const jobs =
    Number.isFinite(limit) && limit > 0 ? allJobs.slice(0, Math.floor(limit)) : allJobs;

  return NextResponse.json(
    { jobs: jobs.map(serializePostJob), unseenCount },
    { status: 200, headers: NO_STORE },
  );
}
