import { getVoiceEngineUrl } from "./voice-utils";

const DEFAULT_QDRANT_URL = "http://127.0.0.1:6333";

const QUOTA_PATTERN = /RESOURCE_EXHAUSTED|rate[_\s-]?limit|quota|too many requests|insufficient_quota/i;

/**
 * True when an upstream AI call hit a rate limit / quota / transient server
 * failure and should fall back to the local engine.
 */
export function isRateLimitOrQuotaError(status: number, bodyText?: string): boolean {
  if (status === 429 || status === 503 || status === 500) return true;
  if (typeof bodyText === "string" && bodyText.length > 0) {
    return QUOTA_PATTERN.test(bodyText);
  }
  return false;
}

/**
 * Returns a plain header object, injecting X-Fallback-Token when
 * FALLBACK_API_TOKEN is configured. Extra headers are preserved.
 */
export function fallbackHeaders(extra?: HeadersInit): Record<string, string> {
  const normalized = new Headers(extra);
  const token = process.env.FALLBACK_API_TOKEN?.trim();
  if (token) {
    normalized.set("x-fallback-token", token);
  }
  const headers: Record<string, string> = {};
  normalized.forEach((value, key) => {
    headers[key] = value;
  });
  return headers;
}

export function getFallbackVoiceBaseUrl(): string {
  return getVoiceEngineUrl();
}

export function getFallbackQdrantBaseUrl(): string {
  const configured = process.env.QDRANT_URL?.trim();
  return (configured || DEFAULT_QDRANT_URL).replace(/\/+$/, "");
}

function normalizePath(path: string): string {
  if (!path) return "";
  return path.startsWith("/") ? path : `/${path}`;
}

/** Calls the local voice engine with the fallback token header injected. */
export function fetchFallbackVoice(path: string, init: RequestInit = {}): Promise<Response> {
  const url = `${getFallbackVoiceBaseUrl()}${normalizePath(path)}`;
  return fetch(url, {
    ...init,
    headers: fallbackHeaders(init.headers),
    cache: init.cache ?? "no-store",
  });
}

/** Calls the local/fallback Qdrant service with the fallback token header injected. */
export function fetchFallbackQdrant(path: string, init: RequestInit = {}): Promise<Response> {
  const url = `${getFallbackQdrantBaseUrl()}${normalizePath(path)}`;
  return fetch(url, {
    ...init,
    headers: fallbackHeaders(init.headers),
    cache: init.cache ?? "no-store",
  });
}
