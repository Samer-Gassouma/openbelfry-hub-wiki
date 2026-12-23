import { createHash } from "node:crypto";

import { listWikiPages, type WikiPage } from "./db";
import {
  fallbackHeaders,
  fetchFallbackVoice,
  isRateLimitOrQuotaError,
} from "./fallback-fetch";

export const EMBEDDING_DIMENSION = 768;
export const WIKI_COLLECTION = "wiki_entries";
export const ANCHOR_COLLECTION = "hub_anchors";

export type EmbeddingModel =
  | "gemini-embedding-001"
  | "text-embedding-004"
  | "local-voice-engine"
  | "local";

const DEFAULT_QDRANT_URL = "http://127.0.0.1:6333";
const DEFAULT_TIMEOUT_MS = 4_000;
const GEMINI_EMBEDDING_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

/** Last embedding engine that produced a vector (or the expected engine before first use). */
let activeEmbeddingModel: EmbeddingModel | null = null;

export function getEmbeddingModel(): EmbeddingModel {
  if (activeEmbeddingModel) return activeEmbeddingModel;
  return process.env.GEMINI_API_KEY?.trim() ? "gemini-embedding-001" : "local";
}

export interface QdrantPointPayload {
  page_id: string;
  slug: string;
  title: string;
  summary: string;
  category: string;
  status: string;
  room_id: string | null;
  location_mode: string;
  required_role: string;
  entry_type: string;
  parent_slug: string | null;
  updated_at: string;
  embeddingModel: string;
  [key: string]: unknown;
}

export interface SearchResult {
  id: string;
  score: number;
  payload: QdrantPointPayload;
}

export interface QdrantHealth {
  ok: boolean;
  url: string;
  collections: string[] | null;
  embeddingModel: EmbeddingModel;
  error?: string;
}

export function getQdrantUrl(): string {
  const configured = process.env.QDRANT_URL?.trim() || DEFAULT_QDRANT_URL;
  return configured.replace(/\/+$/, "");
}

async function qdrantFetch(
  path: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const url = `${getQdrantUrl()}${path}`;
  return fetch(url, {
    ...init,
    headers: fallbackHeaders({
      "Content-Type": "application/json",
      ...(init.headers
        ? Object.fromEntries(new Headers(init.headers).entries())
        : {}),
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** Deterministic UUID (SHA-256 formatted as a UUID v5-like string) from an arbitrary id. */
export function deterministicUuid(value: string): string {
  const hash = createHash("sha256").update(value).digest("hex");
  const variant = ((parseInt(hash[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `5${hash.slice(13, 16)}`,
    `${variant}${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join("-");
}

/** Builds a deterministic 768-dim vector from word tokens and character 3-grams. */
export function localEmbedding(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSION).fill(0);
  const normalized = text.toLowerCase();
  const tokens = normalized.match(/[a-z0-9]+/g) ?? [];

  const addFeature = (feature: string, weight: number): void => {
    const digest = createHash("sha256").update(feature).digest();
    const bucket = digest.readUInt32BE(0) % EMBEDDING_DIMENSION;
    const sign = digest[4] % 2 === 0 ? 1 : -1;
    vector[bucket] += sign * weight;
  };

  for (const token of tokens) {
    addFeature(`w:${token}`, 1);
    if (token.length >= 3) {
      const padded = `^${token}$`;
      for (let i = 0; i + 3 <= padded.length; i += 1) {
        addFeature(`g:${padded.slice(i, i + 3)}`, 0.35);
      }
    }
  }

  if (tokens.length === 0) {
    addFeature(`raw:${normalized.trim()}`, 1);
  }

  let normSq = 0;
  for (const value of vector) normSq += value * value;
  const norm = Math.sqrt(normSq);
  if (norm === 0) return vector;
  return vector.map((value) => value / norm);
}

type RemoteEmbeddingModel = Exclude<EmbeddingModel, "local">;

interface GeminiEmbeddingAttempt {
  status: number;
  values: number[] | null;
}

function isValidEmbeddingVector(values: unknown): values is number[] {
  return (
    Array.isArray(values) &&
    values.length === EMBEDDING_DIMENSION &&
    values.every((value) => typeof value === "number" && Number.isFinite(value))
  );
}

async function requestGeminiEmbedding(
  text: string,
  apiKey: string,
  model: RemoteEmbeddingModel,
): Promise<GeminiEmbeddingAttempt> {
  try {
    const response = await fetch(
      `${GEMINI_EMBEDDING_BASE}/${model}:embedContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: { parts: [{ text }] },
          outputDimensionality: EMBEDDING_DIMENSION,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      },
    );
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      if (isRateLimitOrQuotaError(response.status, body)) {
        console.warn(
          `[qdrant] Gemini embedding rate-limited/quota error (HTTP ${response.status}); falling back to local embeddings.`,
        );
      }
      return { status: response.status, values: null };
    }
    const payload = (await response.json()) as {
      embedding?: { values?: unknown };
    };
    const values = payload.embedding?.values;
    if (!isValidEmbeddingVector(values)) {
      return { status: response.status, values: null };
    }
    return { status: response.status, values };
  } catch {
    return { status: 0, values: null };
  }
}

/**
 * Tries gemini-embedding-001 first (768-dim via outputDimensionality), then
 * falls back to text-embedding-004 only when the primary model returns 404.
 */
async function geminiEmbedding(
  text: string,
  apiKey: string,
): Promise<{ model: RemoteEmbeddingModel; values: number[] } | null> {
  const primary = await requestGeminiEmbedding(text, apiKey, "gemini-embedding-001");
  if (primary.values) {
    return { model: "gemini-embedding-001", values: primary.values };
  }
  if (primary.status === 404) {
    const fallback = await requestGeminiEmbedding(text, apiKey, "text-embedding-004");
    if (fallback.values) {
      return { model: "text-embedding-004", values: fallback.values };
    }
  }
  return null;
}

function adaptVectorLength(values: number[]): number[] | null {
  if (values.length === 0 || !values.every((value) => Number.isFinite(value))) return null;
  if (values.length === EMBEDDING_DIMENSION) return values;
  // Local voice-engine models may emit a different dimension; pad/truncate and
  // L2-normalize so Qdrant (768-dim cosine) stays compatible.
  const out = new Array<number>(EMBEDDING_DIMENSION).fill(0);
  const count = Math.min(values.length, EMBEDDING_DIMENSION);
  for (let i = 0; i < count; i += 1) out[i] = values[i];
  let normSq = 0;
  for (const value of out) normSq += value * value;
  const norm = Math.sqrt(normSq);
  return norm > 0 ? out.map((value) => value / norm) : null;
}

/** Calls the local voice engine /embed endpoint with the fallback token header. */
async function voiceEngineEmbedding(text: string): Promise<number[] | null> {
  try {
    const response = await fetchFallbackVoice("/embed", {
      method: "POST",
      headers: fallbackHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ texts: [text] }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { embeddings?: unknown };
    const first = Array.isArray(payload.embeddings)
      ? (payload.embeddings[0] as unknown)
      : null;
    if (!Array.isArray(first)) return null;
    const numbers = first.filter(
      (value): value is number => typeof value === "number" && Number.isFinite(value),
    );
    if (numbers.length !== first.length) return null;
    return adaptVectorLength(numbers);
  } catch {
    return null;
  }
}

/**
 * Embeds text into a 768-dim vector. Uses Gemini gemini-embedding-001 (falling
 * back to text-embedding-004 on 404) when GEMINI_API_KEY is set; on rate
 * limits/quota/errors falls back to VOICE_ENGINE_URL/embed, then to a
 * deterministic local hash embedding.
 */
export async function embedText(text: string): Promise<number[]> {
  const { values } = await embedTextWithModel(text);
  return values;
}

/** Embeds text and reports the model that actually produced the vector. */
async function embedTextWithModel(
  text: string,
): Promise<{ values: number[]; model: EmbeddingModel }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (apiKey) {
    const remote = await geminiEmbedding(text, apiKey);
    if (remote) {
      activeEmbeddingModel = remote.model;
      return { values: remote.values, model: remote.model };
    }
    const voiceValues = await voiceEngineEmbedding(text);
    if (voiceValues) {
      activeEmbeddingModel = "local-voice-engine";
      return { values: voiceValues, model: "local-voice-engine" };
    }
  } else if (process.env.VOICE_ENGINE_URL?.trim()) {
    const voiceValues = await voiceEngineEmbedding(text);
    if (voiceValues) {
      activeEmbeddingModel = "local-voice-engine";
      return { values: voiceValues, model: "local-voice-engine" };
    }
  }
  activeEmbeddingModel = "local";
  return { values: localEmbedding(text), model: "local" };
}

function pageToEmbeddingText(page: WikiPage): string {
  const rules = page.rules.length > 0 ? page.rules.join("\n") : "";
  const highlights = page.highlights
    .map((highlight) => `${highlight.label} ${highlight.note ?? ""}`.trim())
    .join("\n");
  return [
    page.title,
    page.summary,
    page.category,
    page.stewardContact,
    page.markdownBody,
    rules,
    highlights,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function pageToPayload(page: WikiPage, embeddingModel: EmbeddingModel): QdrantPointPayload {
  return {
    page_id: page.id,
    slug: page.slug,
    title: page.title,
    summary: page.summary,
    category: page.category,
    status: page.status,
    room_id: page.roomId,
    location_mode: page.locationMode,
    required_role: page.requiredRole,
    entry_type: page.entryType,
    parent_slug: page.parentSlug,
    updated_at: page.updatedAt,
    embeddingModel,
  };
}

/** Ensures the wiki_entries and hub_anchors collections exist with cosine 768-dim vectors. */
export async function ensureQdrantCollections(): Promise<void> {
  for (const collection of [WIKI_COLLECTION, ANCHOR_COLLECTION]) {
    const check = await qdrantFetch(`/collections/${collection}`, { method: "GET" });
    if (check.ok) continue;
    if (check.status !== 404) {
      throw new Error(`Qdrant collection check failed for ${collection}: HTTP ${check.status}`);
    }
    const created = await qdrantFetch(`/collections/${collection}`, {
      method: "PUT",
      body: JSON.stringify({
        vectors: { size: EMBEDDING_DIMENSION, distance: "Cosine" },
      }),
    });
    // 409 means another concurrent startup request already created the collection.
    if (!created.ok && created.status !== 409) {
      const body = await created.text().catch(() => "");
      throw new Error(
        `Failed to create Qdrant collection ${collection}: HTTP ${created.status} ${body}`,
      );
    }
  }
}

/** Upserts a single wiki page into the wiki_entries collection. */
export async function upsertWikiPageInQdrant(page: WikiPage): Promise<void> {
  await ensureQdrantCollections();
  const { values: vector, model } = await embedTextWithModel(pageToEmbeddingText(page));
  const response = await qdrantFetch(`/collections/${WIKI_COLLECTION}/points?wait=true`, {
    method: "PUT",
    body: JSON.stringify({
      points: [
        {
          id: deterministicUuid(page.id),
          vector,
          payload: pageToPayload(page, model),
        },
      ],
    }),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Qdrant upsert failed: HTTP ${response.status} ${body}`);
  }
}

/** Syncs every wiki page from SQLite into Qdrant. Returns the number synced. */
export async function syncAllPagesToQdrant(): Promise<number> {
  return reindexAllPagesInQdrant();
}

/**
 * Re-embeds and re-upserts every wiki page from SQLite into Qdrant, recording
 * the embedding model used per point. Returns the number of reindexed pages.
 */
export async function reindexAllPagesInQdrant(): Promise<number> {
  await ensureQdrantCollections();
  const clearResponse = await qdrantFetch(`/collections/${WIKI_COLLECTION}/points/delete?wait=true`, {
    method: "POST",
    body: JSON.stringify({ filter: {} }),
  });
  if (!clearResponse.ok) {
    const body = await clearResponse.text().catch(() => "");
    throw new Error(`Qdrant clear failed: HTTP ${clearResponse.status} ${body}`);
  }
  const pages = listWikiPages();
  if (pages.length === 0) return 0;

  const points = await Promise.all(
    pages.map(async (page) => {
      const { values: vector, model } = await embedTextWithModel(pageToEmbeddingText(page));
      return {
        id: deterministicUuid(page.id),
        vector,
        payload: pageToPayload(page, model),
      };
    }),
  );

  const response = await qdrantFetch(`/collections/${WIKI_COLLECTION}/points?wait=true`, {
    method: "PUT",
    body: JSON.stringify({ points }),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Qdrant sync failed: HTTP ${response.status} ${body}`);
  }
  return points.length;
}

/**
 * Lists the distinct `embeddingModel` payload values stored in wiki_entries.
 * Points missing the field are represented as null.
 */
export async function listStoredEmbeddingModels(): Promise<Array<string | null>> {
  const seen = new Set<string | null>();
  let offset: string | number | null = null;
  for (let guard = 0; guard < 100; guard += 1) {
    const response = await qdrantFetch(`/collections/${WIKI_COLLECTION}/points/scroll`, {
      method: "POST",
      body: JSON.stringify({
        limit: 256,
        with_payload: ["embeddingModel"],
        with_vector: false,
        ...(offset !== null ? { offset } : {}),
      }),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`Qdrant scroll failed: HTTP ${response.status} ${body}`);
    }
    const payload = (await response.json()) as {
      result?: {
        points?: Array<{ payload?: { embeddingModel?: unknown } }>;
        next_page_offset?: string | number | null;
      };
    };
    for (const point of payload.result?.points ?? []) {
      const model = point.payload?.embeddingModel;
      seen.add(typeof model === "string" && model.trim() ? model : null);
    }
    offset = payload.result?.next_page_offset ?? null;
    if (offset === null) break;
  }
  return [...seen];
}

/** Returns the number of points currently stored in wiki_entries. */
export async function countWikiEntries(): Promise<number> {
  const response = await qdrantFetch(`/collections/${WIKI_COLLECTION}/points/count`, {
    method: "POST",
    body: JSON.stringify({ exact: false }),
  });
  if (!response.ok) {
    throw new Error(`Qdrant count failed: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { result?: { count?: unknown } };
  return typeof payload.result?.count === "number" ? payload.result.count : 0;
}

export interface SearchWikiEntriesOptions {
  category?: string;
  roomId?: string;
  limit?: number;
  /** When true, exclude sub-post threads (entry_type == 'thread'). */
  topLevelOnly?: boolean;
}

/** Semantic search over wiki_entries. Throws when Qdrant is unreachable or errors. */
export async function searchWikiEntries(
  query: string,
  options: SearchWikiEntriesOptions = {},
): Promise<SearchResult[]> {
  const vector = await embedText(query);
  const must: Array<Record<string, unknown>> = [
    { key: "status", match: { value: "published" } },
  ];
  if (options.category) {
    must.push({ key: "category", match: { value: options.category } });
  }
  if (options.roomId) {
    must.push({ key: "room_id", match: { value: options.roomId } });
  }
  const filter: Record<string, unknown> = { must };
  if (options.topLevelOnly) {
    filter.must_not = [{ key: "entry_type", match: { value: "thread" } }];
  }

  const response = await qdrantFetch(`/collections/${WIKI_COLLECTION}/points/search`, {
    method: "POST",
    body: JSON.stringify({
      vector,
      limit: options.limit ?? 10,
      with_payload: true,
      filter,
    }),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Qdrant search failed: HTTP ${response.status} ${body}`);
  }

  const payload = (await response.json()) as {
    result?: Array<{ id: string | number; score: number; payload?: unknown }>;
  };
  return (payload.result ?? []).map((item) => ({
    id: String(item.id),
    score: typeof item.score === "number" ? item.score : 0,
    payload: (item.payload ?? {}) as QdrantPointPayload,
  }));
}

/** Checks whether the Qdrant server is reachable and lists its collections. */
export async function checkQdrantHealth(): Promise<QdrantHealth> {
  const url = getQdrantUrl();
  const embeddingModel = getEmbeddingModel();
  try {
    const response = await qdrantFetch("/collections", { method: "GET" }, 2_500);
    if (!response.ok) {
      return {
        ok: false,
        url,
        collections: null,
        embeddingModel,
        error: `HTTP ${response.status}`,
      };
    }
    const payload = (await response.json()) as {
      result?: { collections?: Array<{ name?: string }> };
    };
    const collections = (payload.result?.collections ?? [])
      .map((collection) => collection.name)
      .filter((name): name is string => typeof name === "string");
    return { ok: true, url, collections, embeddingModel };
  } catch (error) {
    return {
      ok: false,
      url,
      collections: null,
      embeddingModel,
      error: error instanceof Error ? error.message : "unreachable",
    };
  }
}
