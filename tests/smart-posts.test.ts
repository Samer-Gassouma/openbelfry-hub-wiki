import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as mediaGet, HEAD as mediaHead } from "@/app/api/media/[...path]/route";
import { POST as assistPost } from "@/app/api/posts/assist/route";
import { POST as fromVideoPost } from "@/app/api/posts/from-video/route";
import { POST as fromVoicePost } from "@/app/api/posts/from-voice/route";
import { GET as jobGet } from "@/app/api/posts/jobs/[id]/route";
import { POST as jobRetryPost } from "@/app/api/posts/jobs/[id]/retry/route";
import { POST as jobSeenPost } from "@/app/api/posts/jobs/[id]/seen/route";
import { GET as jobsListGet } from "@/app/api/posts/jobs/route";
import { closeDb, getDb } from "@/lib/db";
import { createDemoSession } from "@/lib/demo-data";
import {
  createPostJob,
  getMediaRoot,
  getPostJob,
  listPostJobs,
  markPostJobSeen,
  resetPostJobForRetry,
  updatePostJob,
} from "@/lib/post-jobs";
import { SESSION_COOKIE_NAME, sealSession } from "@/lib/session";

const BASE = "http://localhost:3000";
const SECRET = "smart-post-test-secret-0123456789abcdef0123456789abcdef";

type Role = "member" | "editor" | "host" | "admin";

function cookieFor(role: Role): string {
  const base = createDemoSession("valleyofthecommons.com");
  const session =
    role === "editor"
      ? { ...base, hubRole: "editor" as const }
      : role === "host"
        ? { ...base, steward: true }
        : role === "admin"
          ? { ...base, email: "dev@belfry.local" }
          : base;
  return `${SESSION_COOKIE_NAME}=${sealSession(session)}`;
}

let sampleVideo: Buffer | null = null;
let silentVideo: Buffer | null = null;

function makeRequest(
  pathname: string,
  init: ConstructorParameters<typeof NextRequest>[1] = {},
): NextRequest {
  return new NextRequest(new URL(pathname, BASE), init);
}

/** Builds a request carrying a signed editor session cookie. */
function makeEditorRequest(
  pathname: string,
  init: ConstructorParameters<typeof NextRequest>[1] = {},
): NextRequest {
  const headers = new Headers(init?.headers);
  headers.set("cookie", cookieFor("editor"));
  return makeRequest(pathname, { ...init, headers });
}

function makeVideo(durationSeconds: number, withAudio: boolean): Buffer | null {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-video-src-"));
  const out = path.join(dir, "sample.mp4");
  const args = [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    `testsrc=duration=${durationSeconds}:size=160x120:rate=10`,
  ];
  if (withAudio) {
    args.push("-f", "lavfi", "-i", `sine=frequency=440:duration=${durationSeconds}`, "-shortest");
  }
  args.push("-c:v", "mpeg4");
  if (withAudio) args.push("-c:a", "aac");
  args.push(out);
  try {
    execFileSync("ffmpeg", args, { timeout: 30_000, stdio: "ignore" });
    const buffer = fs.readFileSync(out);
    return buffer.byteLength > 0 ? buffer : null;
  } catch {
    return null;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

beforeAll(() => {
  sampleVideo = makeVideo(3, true);
  silentVideo = makeVideo(2.5, false);
});

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DOMAIN", "valleyofthecommons.com");
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DEMO_MODE", "true");
  vi.stubEnv("QDRANT_URL", "http://127.0.0.1:1");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("GROQ_API_KEY", "");
  vi.stubEnv("VOICE_ENGINE_URL", "http://127.0.0.1:1");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-smartpost-"));
  vi.stubEnv("DATA_DIR", dir);
  closeDb();
});

afterEach(() => {
  closeDb();
  const dir = process.env.DATA_DIR;
  if (dir && dir.includes("hub-wiki-smartpost-")) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

afterAll(() => {
  sampleVideo = null;
  silentVideo = null;
});

async function pollJob(
  id: string,
  timeoutMs = 20_000,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  let lastJob: Record<string, unknown> | null = null;
  while (Date.now() < deadline) {
    const response = await jobGet(
      makeRequest(`/api/posts/jobs/${id}`, { headers: { cookie: cookieFor("editor") } }),
      {
        params: Promise.resolve({ id }),
      },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { job: Record<string, unknown> };
    lastJob = body.job;
    if (body.job.status === "ready" || body.job.status === "failed") {
      return body.job;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`Timed out waiting for job ${id}: ${JSON.stringify(lastJob)}`);
}

function stubSttAndOfflineQdrant(transcript: string) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/stt")) {
      return new Response(JSON.stringify({ text: transcript }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error(`offline fetch: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function jobParams(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

describe("post_jobs database lifecycle", () => {
  it("creates, reads, lists, updates, marks seen, resets, and persists jobs", () => {
    const mediaRoot = getMediaRoot();
    expect(mediaRoot).toBe(path.join(process.env.DATA_DIR!, "media"));
    expect(fs.existsSync(mediaRoot)).toBe(true);

    const created = createPostJob({
      mode: "voice",
      inputMediaPath: "/tmp/voice.webm",
      inputMediaUrl: "/api/media/jobs/voice-1/source.webm",
      roomId: "kitchen-coffee",
      authorId: "author-1",
    });
    expect(created.id).toMatch(/^job-/);
    expect(created).toMatchObject({
      mode: "voice",
      status: "queued",
      stage: "queued",
      progress: 0,
      roomId: "kitchen-coffee",
      authorId: "author-1",
      inputMediaPath: "/tmp/voice.webm",
      inputMediaUrl: "/api/media/jobs/voice-1/source.webm",
      resultJson: null,
      errorMessage: null,
      seenAt: null,
    });
    expect(created.createdAt).toBeTruthy();
    expect(created.updatedAt).toBe(created.createdAt);

    // All required columns exist in the same SQLite database.
    const columns = (
      getDb().prepare("PRAGMA table_info(post_jobs)").all() as Array<{ name: string }>
    ).map((row) => row.name);
    for (const column of [
      "id",
      "mode",
      "status",
      "stage",
      "progress",
      "room_id",
      "author_id",
      "input_media_path",
      "input_media_url",
      "result_json",
      "error_message",
      "created_at",
      "updated_at",
      "seen_at",
    ]) {
      expect(columns).toContain(column);
    }

    expect(getPostJob(created.id)?.id).toBe(created.id);
    expect(getPostJob("missing-job")).toBeNull();

    const second = createPostJob({
      id: "job-video-1",
      mode: "video",
      inputMediaPath: "/tmp/video.mp4",
      inputMediaUrl: null,
    });
    expect(second.mode).toBe("video");
    const listed = listPostJobs();
    expect(listed.map((job) => job.id)).toContain(created.id);
    expect(listed.map((job) => job.id)).toContain("job-video-1");
    expect(listPostJobs(1).length).toBe(1);

    const updated = updatePostJob(created.id, {
      status: "processing",
      stage: "transcribing",
      progress: 45,
    });
    expect(updated).toMatchObject({ status: "processing", stage: "transcribing", progress: 45 });
    expect(updated?.updatedAt).toBeTruthy();

    const seen = markPostJobSeen(created.id);
    expect(seen?.seenAt).toBeTruthy();
    expect(getPostJob(created.id)?.seenAt).toBe(seen?.seenAt);
    expect(markPostJobSeen("missing-job")).toBeNull();

    updatePostJob(created.id, {
      resultJson: JSON.stringify({ title: "Done" }),
      status: "failed",
      errorMessage: "boom",
    });
    const reset = resetPostJobForRetry(created.id);
    expect(reset).toMatchObject({
      status: "queued",
      stage: "queued",
      progress: 0,
      resultJson: null,
      errorMessage: null,
      seenAt: null,
    });
    expect(resetPostJobForRetry("missing-job")).toBeNull();

    // Jobs persist across a fresh SQLite connection.
    closeDb();
    expect(getPostJob(created.id)?.mode).toBe("voice");
    expect(listPostJobs()).toHaveLength(2);
  });
});

describe("GET/HEAD /api/media/[...path]", () => {
  it("serves full files with Content-Type and supports HEAD", async () => {
    const mediaRoot = getMediaRoot();
    const dir = path.join(mediaRoot, "jobs", "range-job");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "clip.mp4"), "0123456789abcdef");
    fs.writeFileSync(path.join(dir, "shot.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));

    const ctx = { params: Promise.resolve({ path: ["jobs", "range-job", "clip.mp4"] }) };
    const full = await mediaGet(makeRequest("/api/media/jobs/range-job/clip.mp4"), ctx);
    expect(full.status).toBe(200);
    expect(full.headers.get("content-type")).toBe("video/mp4");
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("content-length")).toBe("16");
    expect(await full.text()).toBe("0123456789abcdef");

    const head = await mediaHead(
      makeRequest("/api/media/jobs/range-job/clip.mp4", { method: "HEAD" }),
      { params: Promise.resolve({ path: ["jobs", "range-job", "clip.mp4"] }) },
    );
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe("16");
    expect(head.headers.get("accept-ranges")).toBe("bytes");
    expect((await head.arrayBuffer()).byteLength).toBe(0);

    const png = await mediaGet(makeRequest("/api/media/jobs/range-job/shot.png"), {
      params: Promise.resolve({ path: ["jobs", "range-job", "shot.png"] }),
    });
    expect(png.status).toBe(200);
    expect(png.headers.get("content-type")).toBe("image/png");
    expect(Array.from(new Uint8Array(await png.arrayBuffer())).slice(0, 4)).toEqual([
      0x89, 0x50, 0x4e, 0x47,
    ]);
  });

  it("serves byte ranges, suffix ranges, and rejects invalid ranges", async () => {
    const mediaRoot = getMediaRoot();
    const dir = path.join(mediaRoot, "jobs", "range-job-2");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "clip.mp4"), "0123456789abcdef");

    const makeCtx = () => ({
      params: Promise.resolve({ path: ["jobs", "range-job-2", "clip.mp4"] }),
    });

    const partial = await mediaGet(
      makeRequest("/api/media/jobs/range-job-2/clip.mp4", { headers: { range: "bytes=4-7" } }),
      makeCtx(),
    );
    expect(partial.status).toBe(206);
    expect(partial.headers.get("content-range")).toBe("bytes 4-7/16");
    expect(partial.headers.get("content-length")).toBe("4");
    expect(partial.headers.get("accept-ranges")).toBe("bytes");
    expect(await partial.text()).toBe("4567");

    const suffix = await mediaGet(
      makeRequest("/api/media/jobs/range-job-2/clip.mp4", { headers: { range: "bytes=-4" } }),
      makeCtx(),
    );
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get("content-range")).toBe("bytes 12-15/16");
    expect(await suffix.text()).toBe("cdef");

    const openEnded = await mediaGet(
      makeRequest("/api/media/jobs/range-job-2/clip.mp4", { headers: { range: "bytes=10-" } }),
      makeCtx(),
    );
    expect(openEnded.status).toBe(206);
    expect(openEnded.headers.get("content-range")).toBe("bytes 10-15/16");
    expect(await openEnded.text()).toBe("abcdef");

    const headRange = await mediaHead(
      makeRequest("/api/media/jobs/range-job-2/clip.mp4", {
        method: "HEAD",
        headers: { range: "bytes=0-3" },
      }),
      makeCtx(),
    );
    expect(headRange.status).toBe(206);
    expect(headRange.headers.get("content-range")).toBe("bytes 0-3/16");
    expect(headRange.headers.get("content-length")).toBe("4");
    expect((await headRange.arrayBuffer()).byteLength).toBe(0);

    const unsatisfiable = await mediaGet(
      makeRequest("/api/media/jobs/range-job-2/clip.mp4", { headers: { range: "bytes=99-120" } }),
      makeCtx(),
    );
    expect(unsatisfiable.status).toBe(416);
    expect(unsatisfiable.headers.get("content-range")).toBe("bytes */16");

    const malformed = await mediaGet(
      makeRequest("/api/media/jobs/range-job-2/clip.mp4", { headers: { range: "bytes=-" } }),
      makeCtx(),
    );
    expect(malformed.status).toBe(416);
  });

  it("blocks path traversal and returns 404 for missing files", async () => {
    const traversal = await mediaGet(makeRequest("/api/media/..%2Fwiki.db"), {
      params: Promise.resolve({ path: ["..", "wiki.db"] }),
    });
    expect(traversal.status).toBe(400);

    const nestedTraversal = await mediaGet(makeRequest("/api/media/x"), {
      params: Promise.resolve({ path: ["jobs", "..", "..", "wiki.db"] }),
    });
    expect(nestedTraversal.status).toBe(400);

    const absoluteSegment = await mediaGet(makeRequest("/api/media/x"), {
      params: Promise.resolve({ path: ["/etc/passwd"] }),
    });
    expect(absoluteSegment.status).toBe(400);

    const missing = await mediaGet(makeRequest("/api/media/jobs/nope/missing.mp4"), {
      params: Promise.resolve({ path: ["jobs", "nope", "missing.mp4"] }),
    });
    expect(missing.status).toBe(404);
  });
});

describe("POST /api/posts/assist", () => {
  it("returns deterministic title, summary, and related posts without API keys", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );

    const response = await assistPost(
      makeEditorRequest("/api/posts/assist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          content:
            "## Espresso machine cleaning routine\n\nBackflush the group head every evening and rinse the steam wand after each milk drink.",
          roomId: "kitchen-coffee",
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as {
      title: string;
      summary: string;
      related_posts: Array<{
        title: string;
        slug: string;
        url: string;
        snippet: string;
        score: number;
      }>;
    };
    expect(body.title).toBe("Espresso machine cleaning routine");
    expect(body.summary).toContain("Backflush the group head");
    expect(body.related_posts.length).toBeGreaterThanOrEqual(3);
    expect(body.related_posts.length).toBeLessThanOrEqual(5);
    for (const post of body.related_posts) {
      expect(post.title).toBeTruthy();
      expect(post.slug).toBeTruthy();
      expect(post.url).toBe(`/wiki/${post.slug}`);
      expect(typeof post.snippet).toBe("string");
      expect(typeof post.score).toBe("number");
      expect(post.score).toBeGreaterThanOrEqual(0);
      expect(post.score).toBeLessThanOrEqual(1);
    }
  });

  it("uses Groq when GROQ_API_KEY is configured", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-groq-key");
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      void init;
      const url = String(input);
      if (url.includes("api.groq.com")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: "Brewed Title",
                    summary: "Brewed summary from the model.",
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error("offline");
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await assistPost(
      makeEditorRequest("/api/posts/assist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: "A note about cleaning the espresso machine." }),
      }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      title: string;
      summary: string;
      related_posts: unknown[];
    };
    expect(body.title).toBe("Brewed Title");
    expect(body.summary).toBe("Brewed summary from the model.");
    expect(body.related_posts.length).toBeGreaterThanOrEqual(3);

    const groqCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).includes("api.groq.com"),
    );
    expect(groqCall).toBeTruthy();
    const requestBody = JSON.parse(String(groqCall?.[1]?.body)) as {
      response_format?: { type?: string };
      messages?: Array<{ role: string; content: string }>;
    };
    expect(requestBody.response_format?.type).toBe("json_object");
    expect(requestBody.messages?.[0]?.role).toBe("system");
  });

  it("validates the request body", async () => {
    const missing = await assistPost(
      makeEditorRequest("/api/posts/assist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "No content" }),
      }),
    );
    expect(missing.status).toBe(400);
    expect(missing.headers.get("cache-control")).toBe("no-store");

    const malformed = await assistPost(
      makeEditorRequest("/api/posts/assist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "not-json",
      }),
    );
    expect(malformed.status).toBe(400);
  });
});

describe("voice post jobs", () => {
  it("transcribes, drafts, finds related posts, and supports list/seen/retry", async () => {
    const transcript =
      "Clean the espresso machine group head and rinse the steam wand every evening. Backflush with water after the last shot.";
    const fetchMock = stubSttAndOfflineQdrant(transcript);

    const form = new FormData();
    form.append(
      "audio",
      new File([new Uint8Array([1, 2, 3, 4, 5, 6])], "note.webm", { type: "audio/webm" }),
    );
    form.append("roomId", "kitchen-coffee");

    const response = await fromVoicePost(
      makeEditorRequest("/api/posts/from-voice", { method: "POST", body: form }),
    );
    expect(response.status).toBe(202);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const created = (await response.json()) as {
      jobId: string;
      job: Record<string, unknown>;
    };
    expect(created.jobId).toMatch(/^job-/);
    expect(created.job.mode).toBe("voice");
    expect(created.job.status).toBe("queued");
    expect(created.job.room_id).toBe("kitchen-coffee");
    const mediaUrl = `/api/media/jobs/${created.jobId}/source.weba`;
    expect(created.job.input_media_url).toBe(mediaUrl);
    expect(fs.existsSync(String(created.job.input_media_path))).toBe(true);
    expect(String(created.job.input_media_path)).toContain(path.join("media", "jobs", created.jobId));

    const finished = await pollJob(created.jobId);
    expect(finished.status).toBe("ready");
    expect(finished.progress).toBe(100);
    expect(finished.error_message).toBeNull();
    const result = finished.result as {
      title: string;
      summary: string;
      markdown: string;
      transcript: string;
      audio_url: string;
      related_posts: Array<{ slug: string; url: string }>;
    };
    expect(finished.result_json).toBeTruthy();
    expect(result.title).toContain("espresso");
    expect(result.summary).toContain("espresso");
    expect(result.transcript).toBe(transcript);
    expect(result.markdown).toContain("## Transcript");
    expect(result.markdown).toContain(transcript);
    expect(result.markdown).toContain("## Related Posts");
    expect(result.audio_url).toBe(mediaUrl);
    expect(result.related_posts.length).toBeGreaterThanOrEqual(3);
    expect(result.related_posts.length).toBeLessThanOrEqual(5);
    expect(fetchMock).toHaveBeenCalled();

    const member = cookieFor("editor");
    const listResponse = await jobsListGet(
      makeRequest("/api/posts/jobs", { headers: { cookie: member } }),
    );
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as {
      jobs: Array<{ id: string }>;
      unseenCount: number;
    };
    expect(listBody.jobs.some((job) => job.id === created.jobId)).toBe(true);
    expect(listBody.unseenCount).toBe(1);

    const seenResponse = await jobSeenPost(
      makeRequest(`/api/posts/jobs/${created.jobId}/seen`, {
        method: "POST",
        headers: { cookie: member },
      }),
      jobParams(created.jobId),
    );
    expect(seenResponse.status).toBe(200);
    const seenBody = (await seenResponse.json()) as {
      job: { seen_at: string | null; seenAt: string | null };
    };
    expect(seenBody.job.seen_at).toBeTruthy();
    expect(seenBody.job.seenAt).toBe(seenBody.job.seen_at);

    const listAfterSeen = (await (
      await jobsListGet(makeRequest("/api/posts/jobs", { headers: { cookie: member } }))
    ).json()) as { unseenCount: number };
    expect(listAfterSeen.unseenCount).toBe(0);

    const retryResponse = await jobRetryPost(
      makeRequest(`/api/posts/jobs/${created.jobId}/retry`, {
        method: "POST",
        headers: { cookie: member },
      }),
      jobParams(created.jobId),
    );
    expect(retryResponse.status).toBe(202);
    const retryBody = (await retryResponse.json()) as {
      job: { status: string; progress: number; result_json: string | null; seen_at: string | null };
    };
    expect(retryBody.job.status).toBe("queued");
    expect(retryBody.job.progress).toBe(0);
    expect(retryBody.job.result_json).toBeNull();
    expect(retryBody.job.seen_at).toBeNull();

    const retried = await pollJob(created.jobId);
    expect(retried.status).toBe("ready");
    expect(retried.progress).toBe(100);

    const missing = await jobGet(
      makeRequest("/api/posts/jobs/missing", { headers: { cookie: member } }),
      jobParams("missing"),
    );
    expect(missing.status).toBe(404);
    const missingSeen = await jobSeenPost(
      makeRequest("/api/posts/jobs/missing/seen", {
        method: "POST",
        headers: { cookie: member },
      }),
      jobParams("missing"),
    );
    expect(missingSeen.status).toBe(404);
    const missingRetry = await jobRetryPost(
      makeRequest("/api/posts/jobs/missing/retry", {
        method: "POST",
        headers: { cookie: member },
      }),
      jobParams("missing"),
    );
    expect(missingRetry.status).toBe(404);
  });

  it("validates multipart upload input", async () => {
    const noForm = await fromVoicePost(
      makeEditorRequest("/api/posts/from-voice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ audio: "nope" }),
      }),
    );
    expect(noForm.status).toBe(400);

    const missingForm = new FormData();
    missingForm.append("note", "no audio");
    const missing = await fromVoicePost(
      makeEditorRequest("/api/posts/from-voice", { method: "POST", body: missingForm }),
    );
    expect(missing.status).toBe(400);
    expect((await missing.json()).error).toBe("missing_audio");

    const emptyForm = new FormData();
    emptyForm.append("audio", new File([], "empty.webm", { type: "audio/webm" }));
    const empty = await fromVoicePost(
      makeEditorRequest("/api/posts/from-voice", { method: "POST", body: emptyForm }),
    );
    expect(empty.status).toBe(400);
    expect((await empty.json()).error).toBe("empty_audio");
  });

  it("marks a job failed with a clear message when transcription is unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network offline");
      }),
    );
    const form = new FormData();
    form.append("audio", new File([new Uint8Array([9, 8, 7])], "note.webm", { type: "audio/webm" }));
    const response = await fromVoicePost(
      makeEditorRequest("/api/posts/from-voice", { method: "POST", body: form }),
    );
    expect(response.status).toBe(202);
    const { jobId } = (await response.json()) as { jobId: string };
    const failed = await pollJob(jobId);
    expect(failed.status).toBe("failed");
    expect(failed.error_message).toMatch(/transcrib/i);
  });
});

describe("video post jobs", () => {
  it("extracts frames, annotates screenshots, and builds the post markdown", async () => {
    expect(sampleVideo).not.toBeNull();
    const transcript =
      "Today we walk through the community kitchen and clean the espresso machine group head and steam wand.";
    stubSttAndOfflineQdrant(transcript);

    const form = new FormData();
    form.append(
      "video",
      new File([new Uint8Array(sampleVideo!)], "walkthrough.mp4", { type: "video/mp4" }),
    );
    form.append("roomId", "kitchen-coffee");

    const response = await fromVideoPost(
      makeEditorRequest("/api/posts/from-video", { method: "POST", body: form }),
    );
    expect(response.status).toBe(202);
    const created = (await response.json()) as { jobId: string; job: Record<string, unknown> };
    expect(created.job.mode).toBe("video");
    expect(created.job.status).toBe("queued");
    const videoUrl = `/api/media/jobs/${created.jobId}/source.mp4`;
    expect(created.job.input_media_url).toBe(videoUrl);

    const finished = await pollJob(created.jobId, 30_000);
    expect(finished.status).toBe("ready");
    expect(finished.progress).toBe(100);
    expect(finished.error_message).toBeNull();

    const result = finished.result as {
      title: string;
      summary: string;
      markdown: string;
      transcript: string;
      video_url: string;
      analysis_source: string;
      related_posts: Array<{ title: string; slug: string; url: string }>;
      frames: Array<{
        index: number;
        time_sec: number;
        image_url: string;
        label: string;
        caption: string;
        box_2d: number[];
      }>;
    };
    expect(result.title).toBeTruthy();
    expect(result.summary).toBeTruthy();
    expect(result.transcript).toBe(transcript);
    expect(result.video_url).toBe(videoUrl);
    expect(result.analysis_source).toBe("fallback");
    expect(result.frames.length).toBeGreaterThanOrEqual(4);
    expect(result.frames.length).toBeLessThanOrEqual(6);
    expect(result.related_posts.length).toBeGreaterThanOrEqual(3);
    expect(result.related_posts.length).toBeLessThanOrEqual(5);

    expect(result.markdown).toContain("## Annotated Screenshots");
    expect(result.markdown).toContain("## Transcript");
    expect(result.markdown).toContain("## Related Posts");
    expect(result.markdown).toContain("## Original Video Reference");
    expect(result.markdown).toContain(videoUrl);
    expect(result.markdown).toMatch(/!\[[^\]]+\]\(\/api\/media\/jobs\/.+\/frame-\d+-annotated\.png\)/);
    for (const post of result.related_posts) {
      expect(result.markdown).toContain(`- [${post.title}](${post.url})`);
    }

    const mediaRoot = getMediaRoot();
    for (const frame of result.frames) {
      expect(frame.image_url).toMatch(
        new RegExp(`^/api/media/jobs/${created.jobId}/frame-\\d+-annotated\\.png$`),
      );
      expect(frame.label).toBeTruthy();
      expect(frame.caption).toBeTruthy();
      expect(frame.box_2d).toHaveLength(4);
      const relative = frame.image_url.replace(/^\/api\/media\//, "");
      const diskPath = path.join(mediaRoot, ...relative.split("/"));
      expect(fs.existsSync(diskPath)).toBe(true);
      const png = fs.readFileSync(diskPath);
      expect(png.byteLength).toBeGreaterThan(100);
      expect(Array.from(png.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    }

    // Annotated screenshots are served through the media route.
    const firstFrameUrl = result.frames[0]!.image_url;
    const segments = firstFrameUrl.replace(/^\/api\/media\//, "").split("/");
    const imageResponse = await mediaGet(makeRequest(firstFrameUrl), {
      params: Promise.resolve({ path: segments }),
    });
    expect(imageResponse.status).toBe(200);
    expect(imageResponse.headers.get("content-type")).toBe("image/png");
    const imageBytes = new Uint8Array(await imageResponse.arrayBuffer());
    expect(Array.from(imageBytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

    // The original source video is also reachable via Range requests.
    const videoResponse = await mediaGet(
      makeRequest(videoUrl, { headers: { range: "bytes=0-15" } }),
      {
        params: Promise.resolve({
          path: videoUrl.replace(/^\/api\/media\//, "").split("/"),
        }),
      },
    );
    expect(videoResponse.status).toBe(206);
    expect(videoResponse.headers.get("content-type")).toBe("video/mp4");
    expect(videoResponse.headers.get("content-range")).toMatch(/^bytes 0-15\/\d+$/);
  });

  it("deduplicates repeated label words in annotated frame captions", async () => {
    expect(sampleVideo).not.toBeNull();
    vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");
    const visionPayload = {
      title: "Solar water pump demonstration",
      summary: "A workshop walkthrough of the red control box.",
      overview: "The team reviews the solar water pump control box.",
      frames: [
        {
          index: 1,
          label: "red control control red control box",
          caption:
            "red control control red control box shown during the ongoing system demonstration.",
          box_2d: [120, 140, 860, 880],
        },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("generativelanguage.googleapis.com")) {
          return new Response(
            JSON.stringify({
              candidates: [
                { content: { parts: [{ text: JSON.stringify(visionPayload) }] } },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error(`offline fetch: ${url}`);
      }),
    );

    const form = new FormData();
    form.append(
      "video",
      new File([new Uint8Array(sampleVideo!)], "pump.mp4", { type: "video/mp4" }),
    );
    const response = await fromVideoPost(
      makeEditorRequest("/api/posts/from-video", { method: "POST", body: form }),
    );
    expect(response.status).toBe(202);
    const { jobId } = (await response.json()) as { jobId: string };
    const finished = await pollJob(jobId, 30_000);
    expect(finished.status).toBe("ready");
    const result = finished.result as {
      markdown: string;
      frames: Array<{ label: string; caption: string }>;
    };
    expect(result.frames[0]?.label).toBe("Red control box");
    expect(result.markdown).toContain(
      "### 1. Red control box — shown during the ongoing system demonstration.",
    );
    expect(result.markdown).not.toMatch(/control control/i);
    expect(result.markdown).not.toMatch(/control box control box/i);
  });

  it("keeps LLM frame labels and captions when vision indices are duplicated and retries failures", async () => {
    expect(sampleVideo).not.toBeNull();
    vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");
    const visionPayload = {
      title: "Solar water pump demonstration",
      summary: "A workshop walkthrough of the red control box.",
      overview: "The team reviews the solar water pump control box.",
      frames: [
        {
          index: 1,
          label: "Red control box",
          caption: "Red control box — shown during the ongoing system demonstration.",
          box_2d: [120, 140, 860, 880],
        },
        {
          index: 1,
          label: "Battery compartment",
          caption: "The battery compartment holds the pump battery.",
          box_2d: [200, 220, 760, 800],
        },
        {
          index: 1,
          label: "Charge controller",
          caption: "The charge controller regulates power to the pump.",
          box_2d: [180, 200, 780, 820],
        },
        {
          index: 1,
          label: "Pump wiring",
          caption: "Pump wiring connects the controller to the motor.",
          box_2d: [160, 180, 800, 840],
        },
      ],
    };
    let visionCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("generativelanguage.googleapis.com")) {
          visionCalls += 1;
          if (visionCalls === 1) {
            return new Response("upstream error", { status: 503 });
          }
          return new Response(
            JSON.stringify({
              candidates: [
                { content: { parts: [{ text: JSON.stringify(visionPayload) }] } },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error(`offline fetch: ${url}`);
      }),
    );

    const form = new FormData();
    form.append(
      "video",
      new File([new Uint8Array(sampleVideo!)], "pump.mp4", { type: "video/mp4" }),
    );
    const response = await fromVideoPost(
      makeEditorRequest("/api/posts/from-video", { method: "POST", body: form }),
    );
    expect(response.status).toBe(202);
    const { jobId } = (await response.json()) as { jobId: string };
    const finished = await pollJob(jobId, 30_000);
    expect(finished.status).toBe("ready");
    const result = finished.result as {
      markdown: string;
      frames: Array<{ label: string; caption: string }>;
    };
    expect(visionCalls).toBeGreaterThanOrEqual(2);
    expect(result.frames.map((frame) => frame.label)).toEqual([
      "Red control box",
      "Battery compartment",
      "Charge controller",
      "Pump wiring",
    ]);
    expect(result.markdown).toContain(
      "### 1. Red control box — shown during the ongoing system demonstration.",
    );
    expect(result.markdown).toContain("### 2. Battery compartment — holds the pump battery.");
    expect(result.markdown).not.toMatch(/Scene 1|Key moment from the video/);
  });

  it("handles a silent video gracefully without an audio track", async () => {
    expect(silentVideo).not.toBeNull();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      void input;
      throw new Error("no network expected for a silent video");
    });
    vi.stubGlobal("fetch", fetchMock);

    const form = new FormData();
    form.append(
      "video",
      new File([new Uint8Array(silentVideo!)], "silent.mp4", { type: "video/mp4" }),
    );
    const response = await fromVideoPost(
      makeEditorRequest("/api/posts/from-video", { method: "POST", body: form }),
    );
    expect(response.status).toBe(202);
    const { jobId } = (await response.json()) as { jobId: string };
    const finished = await pollJob(jobId, 30_000);
    expect(finished.status).toBe("ready");
    const result = finished.result as {
      transcript: string;
      markdown: string;
      frames: unknown[];
    };
    expect(result.transcript).toBe("");
    expect(result.frames.length).toBeGreaterThanOrEqual(4);
    expect(result.markdown).toContain("## Original Video Reference");
    expect(
      fetchMock.mock.calls.some((call) => String(call[0]).includes("/stt")),
    ).toBe(false);
  });

  it("fails cleanly for an invalid video file", async () => {
    const form = new FormData();
    form.append(
      "video",
      new File([new TextEncoder().encode("this is not a video")], "broken.mp4", {
        type: "video/mp4",
      }),
    );
    const response = await fromVideoPost(
      makeEditorRequest("/api/posts/from-video", { method: "POST", body: form }),
    );
    expect(response.status).toBe(202);
    const { jobId } = (await response.json()) as { jobId: string };
    const failed = await pollJob(jobId, 20_000);
    expect(failed.status).toBe("failed");
    expect(String(failed.error_message)).toMatch(/video|frame/i);
  });

  it("validates multipart upload input", async () => {
    const missingForm = new FormData();
    const missing = await fromVideoPost(
      makeEditorRequest("/api/posts/from-video", { method: "POST", body: missingForm }),
    );
    expect(missing.status).toBe(400);
    expect((await missing.json()).error).toBe("missing_video");

    const emptyForm = new FormData();
    emptyForm.append("video", new File([], "empty.mp4", { type: "video/mp4" }));
    const empty = await fromVideoPost(
      makeEditorRequest("/api/posts/from-video", { method: "POST", body: emptyForm }),
    );
    expect(empty.status).toBe(400);
    expect((await empty.json()).error).toBe("empty_video");
  });
});

describe("RBAC for post job routes", () => {
  it("enforces session and canEdit on job list and job endpoints", async () => {
    const unauthList = await jobsListGet(makeRequest("/api/posts/jobs"));
    expect(unauthList.status).toBe(401);
    expect(((await unauthList.json()) as { error: string }).error).toBe("unauthenticated");

    const memberList = await jobsListGet(
      makeRequest("/api/posts/jobs", { headers: { cookie: cookieFor("member") } }),
    );
    expect(memberList.status).toBe(403);

    const editorList = await jobsListGet(
      makeRequest("/api/posts/jobs", { headers: { cookie: cookieFor("editor") } }),
    );
    expect(editorList.status).toBe(200);

    const unauthGet = await jobGet(
      makeRequest("/api/posts/jobs/missing"),
      jobParams("missing"),
    );
    expect(unauthGet.status).toBe(401);

    const unauthSeen = await jobSeenPost(
      makeRequest("/api/posts/jobs/missing/seen", { method: "POST" }),
      jobParams("missing"),
    );
    expect(unauthSeen.status).toBe(401);

    const unauthRetry = await jobRetryPost(
      makeRequest("/api/posts/jobs/missing/retry", { method: "POST" }),
      jobParams("missing"),
    );
    expect(unauthRetry.status).toBe(401);
  });
});
