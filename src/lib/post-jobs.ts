import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { getDataDir, getDb } from "./db";
import { flushPgWrites, isPostgresEnabled, syncTableRowById } from "./pg";

export type PostJobMode = "voice" | "video";
export type PostJobStatus = "queued" | "processing" | "ready" | "failed";

export interface PostJob {
  id: string;
  mode: PostJobMode;
  status: PostJobStatus;
  stage: string;
  progress: number;
  roomId: string | null;
  authorId: string | null;
  inputMediaPath: string;
  inputMediaUrl: string | null;
  resultJson: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  seenAt: string | null;
}

export interface CreatePostJobInput {
  id?: string;
  mode: PostJobMode;
  status?: PostJobStatus;
  stage?: string;
  progress?: number;
  roomId?: string | null;
  authorId?: string | null;
  inputMediaPath: string;
  inputMediaUrl?: string | null;
}

export interface UpdatePostJobPatch {
  status?: PostJobStatus;
  stage?: string;
  progress?: number;
  roomId?: string | null;
  authorId?: string | null;
  inputMediaPath?: string;
  inputMediaUrl?: string | null;
  resultJson?: string | null;
  errorMessage?: string | null;
  seenAt?: string | null;
}

type PostJobRow = {
  id: string;
  mode: string;
  status: string;
  stage: string;
  progress: number;
  room_id: string | null;
  author_id: string | null;
  input_media_path: string;
  input_media_url: string | null;
  result_json: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  seen_at: string | null;
};

const ensuredPostJobsDbs = new WeakSet<object>();

function ensurePostJobsSchema(): ReturnType<typeof getDb> {
  const db = getDb();
  if (!ensuredPostJobsDbs.has(db)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS post_jobs (
        id TEXT PRIMARY KEY,
        mode TEXT NOT NULL,
        status TEXT NOT NULL,
        stage TEXT NOT NULL,
        progress INTEGER NOT NULL DEFAULT 0,
        room_id TEXT,
        author_id TEXT,
        input_media_path TEXT NOT NULL,
        input_media_url TEXT,
        result_json TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        seen_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_post_jobs_created_at ON post_jobs(created_at);
      CREATE INDEX IF NOT EXISTS idx_post_jobs_status ON post_jobs(status);
    `);
    ensuredPostJobsDbs.add(db);
  }
  return db;
}

function normalizeMode(value: unknown): PostJobMode {
  return value === "video" ? "video" : "voice";
}

function normalizeStatus(value: unknown): PostJobStatus {
  if (value === "processing" || value === "ready" || value === "failed" || value === "queued") {
    return value;
  }
  return "queued";
}

function clampProgress(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function mapPostJob(row: PostJobRow): PostJob {
  return {
    id: row.id,
    mode: normalizeMode(row.mode),
    status: normalizeStatus(row.status),
    stage: row.stage,
    progress: clampProgress(row.progress),
    roomId: row.room_id ?? null,
    authorId: row.author_id ?? null,
    inputMediaPath: row.input_media_path,
    inputMediaUrl: row.input_media_url ?? null,
    resultJson: row.result_json ?? null,
    errorMessage: row.error_message ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    seenAt: row.seen_at ?? null,
  };
}

/** Returns the root directory for served media files (`<DATA_DIR>/media`). */
export function getMediaRoot(): string {
  const root = path.join(getDataDir(), "media");
  fs.mkdirSync(root, { recursive: true });
  return root;
}

export function createPostJob(input: CreatePostJobInput): PostJob {
  const db = ensurePostJobsSchema();
  const now = new Date().toISOString();
  const job: PostJob = {
    id: input.id?.trim() || `job-${randomUUID()}`,
    mode: normalizeMode(input.mode),
    status: normalizeStatus(input.status),
    stage: input.stage?.trim() || "queued",
    progress: clampProgress(input.progress),
    roomId: input.roomId?.trim() || null,
    authorId: input.authorId?.trim() || null,
    inputMediaPath: input.inputMediaPath,
    inputMediaUrl: input.inputMediaUrl?.trim() || null,
    resultJson: null,
    errorMessage: null,
    createdAt: now,
    updatedAt: now,
    seenAt: null,
  };

  db.prepare(
    `INSERT INTO post_jobs (
      id, mode, status, stage, progress, room_id, author_id,
      input_media_path, input_media_url, result_json, error_message,
      created_at, updated_at, seen_at
    ) VALUES (
      @id, @mode, @status, @stage, @progress, @roomId, @authorId,
      @inputMediaPath, @inputMediaUrl, @resultJson, @errorMessage,
      @createdAt, @updatedAt, @seenAt
    )`,
  ).run(job);
  syncTableRowById(db, "post_jobs", job.id);

  return job;
}

export function getPostJob(id: string): PostJob | null {
  const db = ensurePostJobsSchema();
  const row = db.prepare("SELECT * FROM post_jobs WHERE id = ?").get(id) as
    | PostJobRow
    | undefined;
  return row ? mapPostJob(row) : null;
}

export function listPostJobs(
  limitOrOptions?: number | { limit?: number },
): PostJob[] {
  const db = ensurePostJobsSchema();
  const limit =
    typeof limitOrOptions === "number"
      ? limitOrOptions
      : typeof limitOrOptions?.limit === "number"
        ? limitOrOptions.limit
        : undefined;
  const safeLimit =
    typeof limit === "number" && Number.isFinite(limit) && limit > 0
      ? Math.floor(limit)
      : null;
  const sql = `SELECT * FROM post_jobs ORDER BY created_at DESC, rowid DESC${
    safeLimit !== null ? " LIMIT ?" : ""
  }`;
  const rows = (safeLimit !== null
    ? db.prepare(sql).all(safeLimit)
    : db.prepare(sql).all()) as PostJobRow[];
  return rows.map(mapPostJob);
}

export function updatePostJob(id: string, patch: UpdatePostJobPatch): PostJob | null {
  const existing = getPostJob(id);
  if (!existing) return null;

  const now = new Date().toISOString();
  const next: PostJob = {
    ...existing,
    status: patch.status !== undefined ? normalizeStatus(patch.status) : existing.status,
    stage: patch.stage !== undefined ? patch.stage : existing.stage,
    progress: patch.progress !== undefined ? clampProgress(patch.progress) : existing.progress,
    roomId: patch.roomId !== undefined ? patch.roomId : existing.roomId,
    authorId: patch.authorId !== undefined ? patch.authorId : existing.authorId,
    inputMediaPath: patch.inputMediaPath ?? existing.inputMediaPath,
    inputMediaUrl:
      patch.inputMediaUrl !== undefined ? patch.inputMediaUrl : existing.inputMediaUrl,
    resultJson: patch.resultJson !== undefined ? patch.resultJson : existing.resultJson,
    errorMessage:
      patch.errorMessage !== undefined ? patch.errorMessage : existing.errorMessage,
    updatedAt: now,
    seenAt: patch.seenAt !== undefined ? patch.seenAt : existing.seenAt,
  };

  const db = ensurePostJobsSchema();
  db.prepare(
    `UPDATE post_jobs SET
      mode = @mode,
      status = @status,
      stage = @stage,
      progress = @progress,
      room_id = @roomId,
      author_id = @authorId,
      input_media_path = @inputMediaPath,
      input_media_url = @inputMediaUrl,
      result_json = @resultJson,
      error_message = @errorMessage,
      updated_at = @updatedAt,
      seen_at = @seenAt
     WHERE id = @id`,
  ).run(next);
  syncTableRowById(db, "post_jobs", next.id);
  if (isPostgresEnabled()) void flushPgWrites().catch(() => undefined);

  return next;
}

export function markPostJobSeen(id: string): PostJob | null {
  const existing = getPostJob(id);
  if (!existing) return null;
  const now = new Date().toISOString();
  const db = ensurePostJobsSchema();
  db.prepare("UPDATE post_jobs SET seen_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
  syncTableRowById(db, "post_jobs", id);
  return { ...existing, seenAt: now, updatedAt: now };
}

export function resetPostJobForRetry(id: string): PostJob | null {
  const existing = getPostJob(id);
  if (!existing) return null;
  const now = new Date().toISOString();
  const db = ensurePostJobsSchema();
  db.prepare(
    `UPDATE post_jobs SET
       status = 'queued',
       stage = 'queued',
       progress = 0,
       result_json = NULL,
       error_message = NULL,
       seen_at = NULL,
       updated_at = ?
     WHERE id = ?`,
  ).run(now, id);
  syncTableRowById(db, "post_jobs", id);
  return {
    ...existing,
    status: "queued",
    stage: "queued",
    progress: 0,
    resultJson: null,
    errorMessage: null,
    seenAt: null,
    updatedAt: now,
  };
}

/** Converts a stored job into a JSON-friendly API object with both naming styles. */
export function serializePostJob(job: PostJob): Record<string, unknown> {
  let result: unknown = null;
  if (job.resultJson) {
    try {
      result = JSON.parse(job.resultJson);
    } catch {
      result = null;
    }
  }
  return {
    id: job.id,
    mode: job.mode,
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    roomId: job.roomId,
    room_id: job.roomId,
    authorId: job.authorId,
    author_id: job.authorId,
    inputMediaPath: job.inputMediaPath,
    input_media_path: job.inputMediaPath,
    inputMediaUrl: job.inputMediaUrl,
    input_media_url: job.inputMediaUrl,
    resultJson: job.resultJson,
    result_json: job.resultJson,
    result,
    errorMessage: job.errorMessage,
    error_message: job.errorMessage,
    createdAt: job.createdAt,
    created_at: job.createdAt,
    updatedAt: job.updatedAt,
    updated_at: job.updatedAt,
    seenAt: job.seenAt,
    seen_at: job.seenAt,
  };
}
