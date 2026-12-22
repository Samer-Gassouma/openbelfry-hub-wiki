import fs from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

import { NextRequest, NextResponse } from "next/server";

import { errorJson } from "@/lib/api-helpers";
import { getUploadsDir } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SAFE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

const EXT_CONTENT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  avif: "image/avif",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  ogv: "video/ogg",
  weba: "audio/webm",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  wav: "audio/wav",
  aac: "audio/aac",
  flac: "audio/flac",
  opus: "audio/opus",
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
  json: "application/json",
  md: "text/markdown; charset=utf-8",
};

interface RouteContext {
  params: Promise<{ filename: string }>;
}

function contentStream(filePath: string, start?: number, end?: number): ReadableStream<Uint8Array> {
  const nodeStream = fs.createReadStream(
    filePath,
    start !== undefined && end !== undefined ? { start, end } : undefined,
  );
  return Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>;
}

/**
 * GET /api/uploads/[filename] — stream a stored upload with HTTP Range (206)
 * support so video seeking works in the browser.
 */
export async function GET(request: NextRequest, context: RouteContext) {
  const { filename } = await context.params;

  if (
    !SAFE_FILENAME.test(filename) ||
    filename.includes("..") ||
    filename.includes("/") ||
    filename.includes("\\")
  ) {
    return errorJson(400, "invalid_filename", "Invalid filename.");
  }

  const uploadsDir = getUploadsDir();
  const filePath = path.resolve(uploadsDir, filename);
  if (!filePath.startsWith(path.resolve(uploadsDir) + path.sep)) {
    return errorJson(400, "invalid_filename", "Invalid filename.");
  }

  let fileStat: Awaited<ReturnType<typeof stat>>;
  try {
    fileStat = await stat(filePath);
  } catch {
    return errorJson(404, "not_found", "File not found.");
  }
  if (!fileStat.isFile()) {
    return errorJson(404, "not_found", "File not found.");
  }

  const ext = filename.includes(".") ? filename.split(".").pop()!.toLowerCase() : "";
  const contentType = EXT_CONTENT_TYPES[ext] ?? "application/octet-stream";
  const size = fileStat.size;

  const baseHeaders: Record<string, string> = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  };

  const rangeHeader = request.headers.get("range");
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      return new NextResponse(null, {
        status: 416,
        headers: { ...baseHeaders, "Content-Range": `bytes */${size}` },
      });
    }

    const [, startRaw, endRaw] = match;
    let start: number;
    let end: number;

    if (startRaw === "" && endRaw === "") {
      return new NextResponse(null, {
        status: 416,
        headers: { ...baseHeaders, "Content-Range": `bytes */${size}` },
      });
    }

    if (startRaw === "") {
      // Suffix range: bytes=-N
      const suffix = Number(endRaw);
      if (!Number.isFinite(suffix) || suffix <= 0) {
        return new NextResponse(null, {
          status: 416,
          headers: { ...baseHeaders, "Content-Range": `bytes */${size}` },
        });
      }
      start = Math.max(0, size - suffix);
      end = size - 1;
    } else {
      start = Number(startRaw);
      end = endRaw === "" ? size - 1 : Math.min(Number(endRaw), size - 1);
    }

    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      start >= size ||
      end < start ||
      size === 0
    ) {
      return new NextResponse(null, {
        status: 416,
        headers: { ...baseHeaders, "Content-Range": `bytes */${size}` },
      });
    }

    const chunkSize = end - start + 1;
    return new NextResponse(contentStream(filePath, start, end), {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Content-Length": String(chunkSize),
      },
    });
  }

  if (request.method === "HEAD") {
    return new NextResponse(null, {
      status: 200,
      headers: { ...baseHeaders, "Content-Length": String(size) },
    });
  }

  return new NextResponse(contentStream(filePath), {
    status: 200,
    headers: { ...baseHeaders, "Content-Length": String(size) },
  });
}

export async function HEAD(request: NextRequest, context: RouteContext) {
  return GET(request, context);
}
