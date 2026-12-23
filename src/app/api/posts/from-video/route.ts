import { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";

import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";
import { createPostJob, getMediaRoot, serializePostJob } from "@/lib/post-jobs";
import { enqueueVideoPostJob } from "@/lib/smart-post";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_VIDEO_BYTES = 250 * 1024 * 1024;

const VIDEO_MIME_TO_EXT: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/x-matroska": "mkv",
  "video/ogg": "ogv",
  "video/x-m4v": "m4v",
};

const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "mkv", "ogv", "m4v"]);

function resolveVideoExtension(file: File): string {
  const mime = (file.type || "").toLowerCase().split(";")[0].trim();
  if (mime && VIDEO_MIME_TO_EXT[mime]) return VIDEO_MIME_TO_EXT[mime];
  const nameExt = file.name.includes(".")
    ? file.name.split(".").pop()!.toLowerCase().replace(/[^a-z0-9]/g, "")
    : "";
  if (nameExt && VIDEO_EXTENSIONS.has(nameExt)) return nameExt;
  return "mp4";
}

function formString(form: FormData, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = form.get(key);
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

/** POST /api/posts/from-video — upload a video and start a background post job. */
export async function POST(request: NextRequest) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canEdit) {
    return errorJson(403, "forbidden", VIEW_ONLY_MESSAGE);
  }
  await ensurePgHydrated();

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.includes("multipart/form-data")) {
    return errorJson(400, "invalid_form", "Expected multipart/form-data with a video field.");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorJson(400, "invalid_form", "Expected multipart/form-data with a video field.");
  }

  const raw = form.get("video") ?? form.get("file");
  if (!(raw instanceof File)) {
    return errorJson(400, "missing_video", "A video file is required.");
  }
  if (raw.size === 0) {
    return errorJson(400, "empty_video", "The uploaded video is empty.");
  }
  if (raw.size > MAX_VIDEO_BYTES) {
    return errorJson(413, "video_too_large", "Video exceeds the 250 MB limit.");
  }

  const authorId = auth.session?.pubkey ?? formString(form, "authorId", "author_id") ?? null;
  const roomId = formString(form, "roomId", "room_id") ?? null;

  const ext = resolveVideoExtension(raw);
  const jobId = `job-${randomUUID()}`;
  const jobDir = path.join(getMediaRoot(), "jobs", jobId);
  const sourceName = `source.${ext}`;
  const destination = path.join(jobDir, sourceName);

  try {
    await fsp.mkdir(jobDir, { recursive: true });
    await fsp.writeFile(destination, Buffer.from(await raw.arrayBuffer()));
  } catch (error) {
    return errorJson(
      500,
      "upload_failed",
      error instanceof Error ? error.message : "Could not save the uploaded video.",
    );
  }

  const mediaUrl = `/api/media/jobs/${jobId}/${sourceName}`;
  const job = createPostJob({
    id: jobId,
    mode: "video",
    inputMediaPath: destination,
    inputMediaUrl: mediaUrl,
    roomId,
    authorId,
  });

  await flushPgWrites();
  const response = NextResponse.json(
    { jobId, job: serializePostJob(job) },
    { status: 202, headers: NO_STORE },
  );
  enqueueVideoPostJob(jobId);
  return response;
}
