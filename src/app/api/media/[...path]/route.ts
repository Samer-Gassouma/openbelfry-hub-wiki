import fs from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";

import { NextRequest, NextResponse } from "next/server";

import { errorJson } from "@/lib/api-helpers";
import { getMediaRoot } from "@/lib/post-jobs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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
  json: "application/json",
  md: "text/markdown; charset=utf-8",
  txt: "text/plain; charset=utf-8",
};

interface RouteContext {
  params: Promise<{ path: string[] }>;
}

function contentStream(
  filePath: string,
  start?: number,
  end?: number,
): ReadableStream<Uint8Array> {
  const nodeStream = fs.createReadStream(
    filePath,
    start !== undefined && end !== undefined ? { start, end } : undefined,
  );
  return Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>;
}

function isValidSegment(segment: unknown): segment is string {
  if (typeof segment !== "string" || !segment) return false;
  if (segment === "." || segment === "..") return false;
  if (segment.includes("/") || segment.includes("\\") || segment.includes("\0")) return false;
  return true;
}

function resolveMediaPath(segments: unknown): string | null {
  if (!Array.isArray(segments) || segments.length === 0) return null;
  if (!segments.every(isValidSegment)) return null;
  const root = path.resolve(getMediaRoot());
  const candidate = path.resolve(root, ...segments);
  if (candidate !== root && !candidate.startsWith(root + path.sep)) return null;
  if (candidate === root) return null;
  return candidate;
}

async function handle(
  request: NextRequest,
  context: RouteContext,
  includeBody: boolean,
): Promise<NextResponse> {
  const { path: segments } = await context.params;
  const filePath = resolveMediaPath(segments);
  if (!filePath) {
    return errorJson(400, "invalid_path", "Invalid media path.");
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

  const ext = filePath.includes(".") ? filePath.split(".").pop()!.toLowerCase() : "";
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
    if (!match || (match[1] === "" && match[2] === "")) {
      return new NextResponse(null, {
        status: 416,
        headers: { ...baseHeaders, "Content-Range": `bytes */${size}` },
      });
    }

    const [, startRaw, endRaw] = match;
    let start: number;
    let end: number;

    if (startRaw === "") {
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
    const headers = {
      ...baseHeaders,
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Content-Length": String(chunkSize),
    };
    if (!includeBody) {
      return new NextResponse(null, { status: 206, headers });
    }
    return new NextResponse(contentStream(filePath, start, end), {
      status: 206,
      headers,
    });
  }

  const headers = { ...baseHeaders, "Content-Length": String(size) };
  if (!includeBody) {
    return new NextResponse(null, { status: 200, headers });
  }
  return new NextResponse(contentStream(filePath), { status: 200, headers });
}

/** GET /api/media/[...path] — serve stored job media with HTTP Range support. */
export async function GET(request: NextRequest, context: RouteContext) {
  return handle(request, context, true);
}

/** HEAD /api/media/[...path] — same headers as GET, without a body. */
export async function HEAD(request: NextRequest, context: RouteContext) {
  return handle(request, context, false);
}
