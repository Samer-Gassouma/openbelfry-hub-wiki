import { createHash, randomBytes } from "node:crypto";

import type {
  BelfryConnectEndpoints,
  BelfryDiscovery,
  BelfryEndpoints,
  BelfryRelays,
  BelfryTokenResponse,
} from "./types";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface BelfryFetchOptions {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

export interface DiscoverBelfryOptions extends BelfryFetchOptions {
  /** Explicit origin override (e.g. http://127.0.0.1:8180 for local OpenBelfry). */
  origin?: string;
}

export interface AuthorizeUrlParams {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod?: "S256";
  prompt?: "none" | "login" | "consent" | "select_account";
  extraParams?: Record<string, string | undefined>;
}

export interface TokenExchangeParams {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}

export interface ResolveNip05Options extends BelfryFetchOptions {
  expectedPubkey?: string;
}

const DEFAULT_TIMEOUT_MS = 4_000;
const HEX_PUBKEY = /^[0-9a-f]{64}$/;

/** Error raised when Belfry rejects a token exchange or returns an invalid payload. */
export class BelfryAuthError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(code: string, message?: string, status?: number) {
    super(message || code);
    this.name = "BelfryAuthError";
    this.code = code;
    this.status = status;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asHttpUrl(value: unknown): string | null {
  const raw = asNonEmptyString(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? raw : null;
  } catch {
    return null;
  }
}

function asRelayUrl(value: unknown): string | null {
  const raw = asNonEmptyString(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "wss:" || url.protocol === "ws:" ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Normalizes a configured community domain into a bare host (optionally with port).
 * Accepts values such as "valleyofthecommons.com", "https://valleyofthecommons.com/".
 */
export function normalizeDomain(input: string): string {
  let value = String(input ?? "").trim().toLowerCase();
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  value = value.split(/[/?#]/, 1)[0] ?? "";

  if (!value || /[\s@\\]/.test(value)) {
    throw new Error(`Invalid Belfry domain: "${input}". Expected a hostname such as valleyofthecommons.com.`);
  }

  let parsed: URL;
  try {
    parsed = new URL(`https://${value}`);
  } catch {
    throw new Error(`Invalid Belfry domain: "${input}". Expected a hostname such as valleyofthecommons.com.`);
  }

  if (!parsed.hostname || parsed.username || parsed.password || parsed.pathname !== "/") {
    throw new Error(`Invalid Belfry domain: "${input}".`);
  }

  return parsed.host;
}

function resolveBelfryOrigin(originInput?: string): string | null {
  const raw = originInput?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * Protocol defaults used when discovery is unreachable or omits a field.
 * authorize: https://belfry.<domain>/connect/authorize
 * token:     https://belfry.<domain>/connect/token
 * logout:    https://belfry.<domain>/connect/logout
 * api:       https://belfry.<domain>/api/v1
 */
export function fallbackBelfryDiscovery(domainInput: string, originInput?: string): BelfryDiscovery {
  const domain = normalizeDomain(domainInput);
  const belfry = resolveBelfryOrigin(originInput) ?? `https://belfry.${domain}`;
  const apiBase = `${belfry}/api/v1`;

  return {
    name: domain,
    domain,
    api: {
      base: apiBase,
      me: `${apiBase}/me`,
    },
    relays: {},
    sign_in: {
      connect: {
        authorize: `${belfry}/connect/authorize`,
        token: `${belfry}/connect/token`,
        logout: `${belfry}/connect/logout`,
      },
    },
  };
}

/** Resolves protocol endpoints from a discovery document, with defaults for missing values. */
export function resolveBelfryEndpoints(
  discovery: BelfryDiscovery,
  apiBaseOverride?: string,
): BelfryEndpoints {
  const fallback = fallbackBelfryDiscovery(discovery.domain);
  const connect = discovery.sign_in?.connect;

  const apiBase =
    asHttpUrl(apiBaseOverride) ??
    asHttpUrl(discovery.api?.base) ??
    fallback.api.base;
  const overrideApplied = Boolean(asHttpUrl(apiBaseOverride));
  const fallbackMe = `${apiBase.replace(/\/+$/, "")}/me`;

  return {
    authorize: asHttpUrl(connect?.authorize) ?? fallback.sign_in?.connect?.authorize ?? "",
    token: asHttpUrl(connect?.token) ?? fallback.sign_in?.connect?.token ?? "",
    logout: asHttpUrl(connect?.logout) ?? fallback.sign_in?.connect?.logout ?? "",
    apiBase: apiBase.replace(/\/+$/, ""),
    me:
      (overrideApplied ? null : asHttpUrl(discovery.api?.me)) ??
      fallbackMe,
  };
}

/**
 * Keeps only the discovery fields needed after sign-in, so the signed session
 * cookie stays comfortably below the 4 KB cookie limit.
 */
export function compactDiscovery(
  discovery: BelfryDiscovery,
  options: { apiBaseOverride?: string } = {},
): BelfryDiscovery {
  const endpoints = resolveBelfryEndpoints(discovery, options.apiBaseOverride);
  const relays: BelfryRelays = {};
  const community = asRelayUrl(discovery.relays?.community);
  const groups = asRelayUrl(discovery.relays?.groups);
  const signer = Array.isArray(discovery.relays?.signer)
    ? discovery.relays.signer.filter((url): url is string => Boolean(asRelayUrl(url)))
    : [];
  if (community) relays.community = community;
  if (groups) relays.groups = groups;
  if (signer.length > 0) relays.signer = signer;

  const compact: BelfryDiscovery = {
    name: discovery.name,
    domain: discovery.domain,
    api: {
      base: endpoints.apiBase,
      me: endpoints.me,
    },
    relays,
    sign_in: {
      connect: {
        authorize: endpoints.authorize,
        token: endpoints.token,
        logout: endpoints.logout,
      },
    },
  };

  const nip05Domain = asNonEmptyString(discovery.nip05_domain);
  if (nip05Domain) compact.nip05_domain = nip05Domain;
  const site = asHttpUrl(discovery.site);
  if (site) compact.site = site;

  return compact;
}

function mergeDiscovery(
  fallback: BelfryDiscovery,
  raw: Record<string, unknown>,
): BelfryDiscovery {
  const rawApi = asRecord(raw.api) ?? {};
  const rawSignIn = asRecord(raw.sign_in) ?? {};
  const rawConnect = asRecord(rawSignIn.connect) ?? {};
  const rawRelays = asRecord(raw.relays) ?? {};
  const fallbackConnect = fallback.sign_in?.connect as BelfryConnectEndpoints;

  const apiBase =
    asHttpUrl(rawApi.base) ?? fallback.api.base;
  const me =
    asHttpUrl(rawApi.me) ?? `${apiBase.replace(/\/+$/, "")}/me`;

  const connect: BelfryConnectEndpoints = {
    authorize: asHttpUrl(rawConnect.authorize) ?? fallbackConnect.authorize,
    token: asHttpUrl(rawConnect.token) ?? fallbackConnect.token,
    logout: asHttpUrl(rawConnect.logout) ?? fallbackConnect.logout,
  };

  const relays: BelfryRelays = {};
  const community = asNonEmptyString(rawRelays.community);
  const groups = asNonEmptyString(rawRelays.groups);
  const signer = Array.isArray(rawRelays.signer)
    ? rawRelays.signer.filter((value): value is string => typeof value === "string" && value.length > 0)
    : [];
  if (community) relays.community = community;
  if (groups) relays.groups = groups;
  if (signer.length > 0) relays.signer = signer;

  const name = asNonEmptyString(raw.name) ?? fallback.name;
  const rawDomain = asNonEmptyString(raw.domain);
  let domain = fallback.domain;
  if (rawDomain) {
    try {
      domain = normalizeDomain(rawDomain);
    } catch {
      domain = fallback.domain;
    }
  }
  const nip05Domain = asNonEmptyString(raw.nip05_domain) ?? fallback.nip05_domain;
  const site = asNonEmptyString(raw.site) ?? fallback.site;

  return {
    ...raw,
    name,
    domain,
    ...(nip05Domain ? { nip05_domain: nip05Domain } : {}),
    ...(site ? { site } : {}),
    api: { ...rawApi, base: apiBase, me },
    relays,
    sign_in: {
      ...rawSignIn,
      connect,
    },
  };
}

/**
 * Fetches https://<domain>/.well-known/belfry.json and fills missing connect
 * endpoints from the protocol defaults. Never throws for network or payload
 * failures: callers receive the fallback discovery document instead.
 */
export async function discoverBelfry(
  domainInput: string,
  options: DiscoverBelfryOptions = {},
): Promise<BelfryDiscovery> {
  const fallback = fallbackBelfryDiscovery(domainInput, options.origin);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const discoveryBase = resolveBelfryOrigin(options.origin) ?? `https://${fallback.domain}`;

  try {
    const response = await fetchImpl(
      `${discoveryBase}/.well-known/belfry.json`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    if (!response.ok) return fallback;

    const raw = asRecord(await response.json());
    if (!raw) return fallback;

    return mergeDiscovery(fallback, raw);
  } catch {
    return fallback;
  }
}

/** Generates a high-entropy PKCE code verifier (43 base64url characters). */
export function generateCodeVerifier(): string {
  return randomBytes(32).toString("base64url");
}

/** Computes the S256 code challenge: BASE64URL(SHA256(ASCII(verifier))). */
export function generateCodeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/** Generates an unguessable OAuth state value (32 base64url characters). */
export function generateState(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * Builds the OAuth 2.0 Authorization Code + PKCE (S256) authorize URL:
 * GET https://belfry.<domain>/connect/authorize?client_id=...&redirect_uri=...
 *     &state=...&code_challenge=...&code_challenge_method=S256
 */
export function buildAuthorizeUrl(
  discovery: BelfryDiscovery,
  params: AuthorizeUrlParams,
): string {
  const method = params.codeChallengeMethod ?? "S256";
  if (method !== "S256") {
    throw new Error("Belfry sign-in requires PKCE with code_challenge_method=S256.");
  }

  const url = new URL(resolveBelfryEndpoints(discovery).authorize);
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (params.prompt) url.searchParams.set("prompt", params.prompt);

  for (const [key, value] of Object.entries(params.extraParams ?? {})) {
    if (value !== undefined && !url.searchParams.has(key)) {
      url.searchParams.set(key, value);
    }
  }

  return url.toString();
}

/**
 * Exchanges an authorization code at POST https://belfry.<domain>/connect/token.
 * Request body is JSON: { grant_type, code, client_id, redirect_uri, code_verifier }.
 */
export async function exchangeAuthorizationCode(
  discovery: BelfryDiscovery,
  params: TokenExchangeParams,
  options: BelfryFetchOptions = {},
): Promise<BelfryTokenResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const tokenEndpoint = resolveBelfryEndpoints(discovery).token;

  let response: Response;
  try {
    response = await fetchImpl(tokenEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        grant_type: "authorization_code",
        code: params.code,
        client_id: params.clientId,
        redirect_uri: params.redirectUri,
        code_verifier: params.codeVerifier,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new BelfryAuthError(
      "network_error",
      "Could not reach Belfry to exchange the authorization code.",
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new BelfryAuthError(
      response.ok ? "invalid_response" : "token_exchange_failed",
      "Belfry returned a response that was not valid JSON.",
      response.status,
    );
  }

  const body = asRecord(payload);
  if (!response.ok) {
    const rawCode = asNonEmptyString(body?.error) ?? `http_${response.status}`;
    const code = /^[a-z0-9_]{1,64}$/i.test(rawCode) ? rawCode.toLowerCase() : "token_exchange_failed";
    const message =
      asNonEmptyString(body?.error_description) ??
      asNonEmptyString(body?.message) ??
      `Belfry rejected the token exchange (${code}).`;
    throw new BelfryAuthError(code, message, response.status);
  }

  const bunkerUrl = asNonEmptyString(body?.bunker_url);
  const tokenType = asNonEmptyString(body?.token_type);
  const pubkey = asNonEmptyString(body?.pubkey)?.toLowerCase() ?? "";
  const npub = asNonEmptyString(body?.npub) ?? "";

  if (
    !bunkerUrl ||
    !bunkerUrl.startsWith("bunker://") ||
    tokenType !== "bunker" ||
    !HEX_PUBKEY.test(pubkey) ||
    !npub.startsWith("npub1")
  ) {
    throw new BelfryAuthError(
      "invalid_response",
      "Belfry returned an unexpected token payload.",
      response.status,
    );
  }

  return {
    bunker_url: bunkerUrl,
    token_type: tokenType,
    pubkey,
    npub,
  };
}

/**
 * Builds the Belfry logout URL, optionally asking Belfry to return to this app:
 * GET https://belfry.<domain>/connect/logout?return_to=<app_url>
 */
export function buildLogoutUrl(
  discovery: BelfryDiscovery,
  returnTo?: string,
): string {
  const url = new URL(resolveBelfryEndpoints(discovery).logout);
  if (returnTo) url.searchParams.set("return_to", returnTo);
  return url.toString();
}

/**
 * Resolves a NIP-05 identifier (name@domain) through
 * https://<domain>/.well-known/nostr.json?name=<name>.
 * Returns the lowercase hex pubkey, or null when unknown or unreachable.
 */
export async function resolveNip05(
  identifier: string,
  options: ResolveNip05Options = {},
): Promise<string | null> {
  const trimmed = String(identifier ?? "").trim();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return null;

  const name = trimmed.slice(0, at);
  let domain: string;
  try {
    domain = normalizeDomain(trimmed.slice(at + 1));
  } catch {
    return null;
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  try {
    const response = await fetchImpl(
      `https://${domain}/.well-known/nostr.json?name=${encodeURIComponent(name)}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    if (!response.ok) return null;

    const body = asRecord(await response.json());
    const names = asRecord(body?.names);
    const pubkey = asNonEmptyString(names?.[name])?.toLowerCase() ?? "";
    if (!HEX_PUBKEY.test(pubkey)) return null;
    if (options.expectedPubkey && pubkey !== options.expectedPubkey.toLowerCase()) {
      return null;
    }
    return pubkey;
  } catch {
    return null;
  }
}
