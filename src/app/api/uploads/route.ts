import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import { getUploadsDir } from "@/lib/db";
import { flushPgWrites } from "@/lib/pg";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/x-matroska": "mkv",
  "video/ogg": "ogv",
  "video/x-m4v": "m4v",
  "audio/webm": "weba",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/aac": "aac",
  "audio/flac": "flac",
  "audio/opus": "opus",
  "model/gltf-binary": "glb",
  "application/octet-stream": "bin",
};

const ALLOWED_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "svg",
  "avif",
  "mp4",
  "webm",
  "mov",
  "mkv",
  "ogv",
  "m4v",
  "weba",
  "m4a",
  "mp3",
  "ogg",
  "oga",
  "wav",
  "aac",
  "flac",
  "opus",
  "glb",
]);

const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "mkv", "ogv", "m4v"]);
const AUDIO_EXTENSIONS = new Set(["weba", "m4a", "mp3", "ogg", "oga", "wav", "aac", "flac", "opus"]);

function resolveExtension(file: File): string | null {
  const nameExt = file.name.includes(".")
    ? file.name.split(".").pop()!.toLowerCase()
    : "";
  const mimeExt = MIME_TO_EXT[file.type];
  if (mimeExt && ALLOWED_EXTENSIONS.has(mimeExt)) return mimeExt;
  if (nameExt && ALLOWED_EXTENSIONS.has(nameExt)) {
    return nameExt === "jpeg" ? "jpg" : nameExt;
  }
  // Allow .glb uploads that arrive as octet-stream with a glb filename.
  if (nameExt === "glb") return "glb";
  return null;
}

function isAllowedFile(file: File, ext: string): boolean {
  if (ext === "glb") return true;
  if (
    file.type.startsWith("image/") ||
    file.type.startsWith("video/") ||
    file.type.startsWith("audio/")
  ) {
    return true;
  }
  // Some browsers send empty MIME types for certain video/audio formats.
  return (
    VIDEO_EXTENSIONS.has(ext) ||
    AUDIO_EXTENSIONS.has(ext) ||
    ext === "png" ||
    ext === "jpg"
  );
}

/** POST /api/uploads — save an image, video, or .glb file (member+ only). */
export async function POST(request: NextRequest) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canEdit) {
    return errorJson(403, "forbidden", VIEW_ONLY_MESSAGE);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorJson(400, "invalid_form", "Expected multipart/form-data.");
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return errorJson(400, "missing_file", 'No file was provided in the "file" field.');
  }
  if (file.size === 0) {
    return errorJson(400, "empty_file", "The uploaded file is empty.");
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return errorJson(413, "file_too_large", "File exceeds the 250 MB upload limit.");
  }

  const ext = resolveExtension(file);
  if (!ext || !isAllowedFile(file, ext)) {
    return errorJson(
      415,
      "unsupported_file_type",
      "Only image, video, audio, and .glb files are supported.",
    );
  }

  const filename = `upload-${Date.now()}-${randomBytes(6).toString("hex")}.${ext}`;
  const uploadsDir = getUploadsDir();
  const destination = path.join(uploadsDir, filename);

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    await fs.writeFile(destination, buffer);
  } catch (error) {
    return errorJson(
      500,
      "upload_failed",
      error instanceof Error ? error.message : "Could not save the uploaded file.",
    );
  }

  const EXT_TO_MIME: Record<string, string> = {
    glb: "model/gltf-binary",
    mp4: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    mkv: "video/x-matroska",
    ogv: "video/ogg",
    m4v: "video/x-m4v",
    weba: "audio/webm",
    m4a: "audio/mp4",
    mp3: "audio/mpeg",
    ogg: "audio/ogg",
    oga: "audio/ogg",
    wav: "audio/wav",
    aac: "audio/aac",
    flac: "audio/flac",
    opus: "audio/opus",
  };
  const mimeType = file.type || EXT_TO_MIME[ext] || "application/octet-stream";

  await flushPgWrites();
  return NextResponse.json(
    {
      url: `/api/uploads/${filename}`,
      filename,
      mimeType,
      size: file.size,
    },
    { status: 201, headers: NO_STORE },
  );
}
