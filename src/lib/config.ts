import { normalizeDomain } from "./belfry-auth";

export const DEFAULT_BELFRY_DOMAIN = "valleyofthecommons.com";
export const DEFAULT_BELFRY_ORIGIN = `https://belfry.${DEFAULT_BELFRY_DOMAIN}`;
export const DEFAULT_APP_URL = "http://localhost:3000";
export const DEFAULT_CLIENT_ID = "openbelfry-hub-wiki";

/** Configured community domain (bare host). Throws when the env value is malformed. */
export function getBelfryDomain(): string {
  const raw = process.env.NEXT_PUBLIC_BELFRY_DOMAIN?.trim() || DEFAULT_BELFRY_DOMAIN;
  return normalizeDomain(raw);
}

/**
 * Optional explicit Belfry origin override (e.g. http://127.0.0.1:8180 for a local
 * OpenBelfry instance). Returns undefined when BELFRY_ORIGIN is unset or empty.
 */
export function getBelfryOriginOverride(): string | undefined {
  const raw = process.env.BELFRY_ORIGIN?.trim();
  if (!raw) return undefined;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid BELFRY_ORIGIN: "${raw}". Expected an absolute http(s) URL.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Invalid BELFRY_ORIGIN: "${raw}". Expected an http(s) URL.`);
  }
  return url.origin;
}

/**
 * Origin of the Belfry server used for discovery and auth endpoints.
 * Defaults to https://belfry.<domain>; overridden by BELFRY_ORIGIN when set.
 */
export function getBelfryOrigin(): string {
  return getBelfryOriginOverride() ?? `https://belfry.${getBelfryDomain()}`;
}

/** Public origin of this app, without a trailing slash (e.g. http://localhost:3000). */
export function getAppUrl(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim() || DEFAULT_APP_URL;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid NEXT_PUBLIC_APP_URL: "${raw}". Expected an absolute http(s) URL.`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Invalid NEXT_PUBLIC_APP_URL: "${raw}". Expected an http(s) URL.`);
  }
  if (url.search || url.hash) {
    throw new Error(`Invalid NEXT_PUBLIC_APP_URL: "${raw}". Remove the query string and fragment.`);
  }

  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path}`;
}

/** Redirect URI registered with Belfry for this deployment. */
export function getCallbackUrl(): string {
  return `${getAppUrl()}/api/auth/callback`;
}

/** OAuth client_id sent to Belfry's /connect endpoints. */
export function getClientId(): string {
  return process.env.BELFRY_CLIENT_ID?.trim() || DEFAULT_CLIENT_ID;
}

/** Optional override for the API base advertised by discovery. */
export function getBelfryApiUrlOverride(): string | undefined {
  const value = process.env.BELFRY_API_URL?.trim();
  return value ? value : undefined;
}

/** Demo mode is opt-in via NEXT_PUBLIC_BELFRY_DEMO_MODE=true. */
export function isDemoModeEnabled(): boolean {
  return process.env.NEXT_PUBLIC_BELFRY_DEMO_MODE === "true";
}

/** Whether cookies should carry the Secure attribute, derived from the app origin. */
export function isSecureAppUrl(): boolean {
  try {
    return getAppUrl().startsWith("https://");
  } catch {
    return false;
  }
}

export interface PublicConfig {
  domain: string;
  appUrl: string;
  callbackUrl: string;
  demoEnabled: boolean;
  clientId: string;
}

/** Non-secret configuration safe to hand to server-rendered pages. */
export function getPublicConfig(): PublicConfig {
  return {
    domain: getBelfryDomain(),
    appUrl: getAppUrl(),
    callbackUrl: getCallbackUrl(),
    demoEnabled: isDemoModeEnabled(),
    clientId: getClientId(),
  };
}
