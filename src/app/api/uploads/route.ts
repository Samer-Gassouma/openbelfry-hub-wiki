import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { NextRequest, NextResponse } from "next/server";

import { errorJson, getRequestAuth, NO_STORE } from "@/lib/api-helpers";
import { getUploadsDir } from "@/lib/db";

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
  "glb",
]);

function resolveExtension(file: File): string | null {
  const nameExt = file.name.includes(".")
    ? file.name.split(".").pop()!.toLowerCase()
    : "";
  if (nameExt && ALLOWED_EXTENSIONS.has(nameExt)) {
    return nameExt === "jpeg" ? "jpg" : nameExt;
  }
  const mimeExt = MIME_TO_EXT[file.type];
  if (mimeExt && ALLOWED_EXTENSIONS.has(mimeExt)) return mimeExt;
  // Allow .glb uploads that arrive as octet-stream with a glb filename.
  if (nameExt === "glb") return "glb";
  return null;
}

function isAllowedFile(file: File, ext: string): boolean {
  if (ext === "glb") return true;
  if (file.type.startsWith("image/") || file.type.startsWith("video/")) return true;
  // Some browsers send empty MIME types for certain video formats.
  return ["mp4", "webm", "mov", "mkv", "ogv"].includes(ext) || ext === "png" || ext === "jpg";
}

/** POST /api/uploads — save an image, video, or .glb file (member+ only). */
export async function POST(request: NextRequest) {
  const auth = getRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canEdit) {
    return errorJson(403, "forbidden", "Only members, hosts, and admins can upload files.");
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
      "Only image, video, and .glb files are supported.",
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

  const mimeType =
    file.type ||
    (ext === "glb"
      ? "model/gltf-binary"
      : ext === "mp4"
        ? "video/mp4"
        : ext === "webm"
          ? "video/webm"
          : "application/octet-stream");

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
