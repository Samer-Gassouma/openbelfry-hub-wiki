import { createHmac, timingSafeEqual } from "node:crypto";

import type {
  BelfrySession,
  NewBelfrySession,
  NewOAuthTransaction,
  OAuthTransaction,
} from "./types";

export const SESSION_COOKIE_NAME = "belfry_session";
export const OAUTH_TX_COOKIE_NAME = "belfry_oauth_tx";
export const SESSION_TTL_SECONDS = 8 * 60 * 60;
export const OAUTH_TX_TTL_SECONDS = 10 * 60;

const TOKEN_VERSION = "v1";
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const PLACEHOLDER_SECRET = "replace-with-32-byte-random-hex";
const DEVELOPMENT_FALLBACK_SECRET = "openbelfry-nextjs-starter-development-secret-do-not-use-in-production";

export interface SealOptions {
  /** Unix timestamp in seconds. Defaults to the current time. */
  now?: number;
  /** Lifetime in seconds. */
  ttlSeconds?: number;
}

export interface CookieOptions {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  path: "/";
  maxAge: number;
  expires?: Date;
}

interface CookieReader {
  get(name: string): { value: string } | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nowInSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/**
 * Returns the HMAC key used to sign cookies.
 * Production requires an explicit, non-placeholder secret of at least 32 characters.
 * Development and test fall back to a known value when SESSION_SECRET is unset.
 */
export function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  const isProduction = process.env.NODE_ENV === "production";

  if (!configured) {
    if (isProduction) {
      throw new Error(
        "SESSION_SECRET is required in production. Generate one with: openssl rand -hex 32",
      );
    }
    return DEVELOPMENT_FALLBACK_SECRET;
  }

  if (isProduction && (configured === PLACEHOLDER_SECRET || configured.length < 32)) {
    throw new Error(
      "SESSION_SECRET must be a random value of at least 32 characters in production. Generate one with: openssl rand -hex 32",
    );
  }

  return configured;
}

function sign(encodedPayload: string): Buffer {
  return createHmac("sha256", getSessionSecret())
    .update(`${TOKEN_VERSION}.${encodedPayload}`)
    .digest();
}

/** Seals a JSON payload as `v1.<base64url payload>.<base64url HMAC-SHA256>`. */
function sealPayload(payload: Record<string, unknown>): string {
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = sign(encodedPayload).toString("base64url");
  return `${TOKEN_VERSION}.${encodedPayload}.${signature}`;
}

/** Verifies the HMAC before decoding. Returns null for anything malformed or tampered with. */
function openPayload(token: string | null | undefined): Record<string, unknown> | null {
  if (typeof token !== "string" || token.length === 0 || token.length > 8192) return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [version, encodedPayload, encodedSignature] = parts;
  if (version !== TOKEN_VERSION || !encodedPayload || !SIGNATURE_PATTERN.test(encodedSignature)) {
    return null;
  }

  let expected: Buffer;
  try {
    expected = sign(encodedPayload);
  } catch {
    return null;
  }

  const provided = Buffer.from(encodedSignature, "base64url");
  // Reject non-canonical base64url encodings (trailing padding bits must be 0)
  // so a mutated final character cannot decode to the same signature bytes.
  if (provided.toString("base64url") !== encodedSignature) return null;
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function hasValidTimestamps(
  payload: Record<string, unknown>,
  now: number,
): payload is Record<string, unknown> & { iat: number; exp: number } {
  if (typeof payload.iat !== "number" || typeof payload.exp !== "number") return false;
  if (!Number.isFinite(payload.iat) || !Number.isFinite(payload.exp)) return false;
  if (payload.iat > now + 300) return false;
  return payload.exp > now && payload.exp > payload.iat;
}

function isBelfrySession(payload: Record<string, unknown>): payload is Record<string, unknown> & BelfrySession {
  return (
    payload.v === 1 &&
    (payload.mode === "belfry" || payload.mode === "demo") &&
    typeof payload.pubkey === "string" &&
    typeof payload.npub === "string" &&
    (payload.nip05 === null || typeof payload.nip05 === "string") &&
    typeof payload.member === "boolean" &&
    typeof payload.steward === "boolean" &&
    (payload.hubRole === undefined ||
      payload.hubRole === "viewer" ||
      payload.hubRole === "member" ||
      payload.hubRole === "editor" ||
      payload.hubRole === "host" ||
      payload.hubRole === "admin") &&
    (payload.email === null || typeof payload.email === "string") &&
    Array.isArray(payload.passes) &&
    isRecord(payload.profile) &&
    isRecord(payload.discovery)
  );
}

function isOAuthTransaction(payload: Record<string, unknown>): payload is Record<string, unknown> & OAuthTransaction {
  return (
    payload.v === 1 &&
    typeof payload.state === "string" &&
    payload.state.length > 0 &&
    typeof payload.codeVerifier === "string" &&
    payload.codeVerifier.length > 0 &&
    typeof payload.redirectUri === "string" &&
    payload.redirectUri.length > 0 &&
    typeof payload.domain === "string" &&
    payload.domain.length > 0
  );
}

/** Signs a session into the cookie token format, adding `v`, `iat`, and `exp`. */
export function sealSession(input: NewBelfrySession, options: SealOptions = {}): string {
  const now = Math.floor(options.now ?? nowInSeconds());
  const ttlSeconds = options.ttlSeconds ?? SESSION_TTL_SECONDS;
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    throw new Error("Session TTL must be a positive number of seconds.");
  }

  const session: BelfrySession = {
    ...input,
    v: 1,
    iat: now,
    exp: now + Math.floor(ttlSeconds),
  };

  return sealPayload(session as unknown as Record<string, unknown>);
}

/** Verifies a session token and returns the session, or null if invalid, tampered with, or expired. */
export function unsealSession(
  token: string | null | undefined,
  options: { now?: number } = {},
): BelfrySession | null {
  const payload = openPayload(token);
  if (!payload) return null;

  const now = Math.floor(options.now ?? nowInSeconds());
  if (!hasValidTimestamps(payload, now)) return null;
  if (!isBelfrySession(payload)) return null;

  return payload as unknown as BelfrySession;
}

/** Signs an OAuth transaction (state + PKCE verifier) into the cookie token format. */
export function sealOAuthTransaction(
  input: NewOAuthTransaction,
  options: SealOptions = {},
): string {
  const now = Math.floor(options.now ?? nowInSeconds());
  const ttlSeconds = options.ttlSeconds ?? OAUTH_TX_TTL_SECONDS;
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    throw new Error("OAuth transaction TTL must be a positive number of seconds.");
  }

  const transaction: OAuthTransaction = {
    ...input,
    v: 1,
    iat: now,
    exp: now + Math.floor(ttlSeconds),
  };

  return sealPayload(transaction as unknown as Record<string, unknown>);
}

/** Verifies an OAuth transaction cookie, or returns null if invalid, tampered with, or expired. */
export function unsealOAuthTransaction(
  token: string | null | undefined,
  options: { now?: number } = {},
): OAuthTransaction | null {
  const payload = openPayload(token);
  if (!payload) return null;

  const now = Math.floor(options.now ?? nowInSeconds());
  if (!hasValidTimestamps(payload, now)) return null;
  if (!isOAuthTransaction(payload)) return null;

  return payload as unknown as OAuthTransaction;
}

/** Cookie attributes for the signed session cookie. */
export function sessionCookieOptions(
  secure: boolean,
  maxAge: number = SESSION_TTL_SECONDS,
): CookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge,
  };
}

/** Cookie attributes for the short-lived OAuth transaction cookie. */
export function oauthTransactionCookieOptions(
  secure: boolean,
  maxAge: number = OAUTH_TX_TTL_SECONDS,
): CookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge,
  };
}

/** Cookie attributes that immediately expire a cookie. */
export function clearCookieOptions(secure: boolean): CookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  };
}

/** Reads and verifies the session cookie from a Next.js request or `cookies()` store. */
export function readSessionFromCookies(
  cookies: CookieReader,
  options: { now?: number } = {},
): BelfrySession | null {
  return unsealSession(cookies.get(SESSION_COOKIE_NAME)?.value, options);
}

/** Reads and verifies the OAuth transaction cookie from a Next.js request or `cookies()` store. */
export function readOAuthTransactionFromCookies(
  cookies: CookieReader,
  options: { now?: number } = {},
): OAuthTransaction | null {
  return unsealOAuthTransaction(cookies.get(OAUTH_TX_COOKIE_NAME)?.value, options);
}

/** Constant-time string comparison for OAuth state values. */
export function safeEqualString(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
