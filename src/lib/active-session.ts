import { isDemoModeEnabled } from "./config";
import { readSessionFromCookies } from "./session";
import type { BelfrySession } from "./types";

interface CookieReader {
  get(name: string): { value: string } | undefined;
}

/**
 * Returns the verified session for a request, treating demo sessions as
 * unauthenticated once demo mode is switched off.
 */
export function getActiveSession(
  cookies: CookieReader,
  options: { now?: number } = {},
): BelfrySession | null {
  const session = readSessionFromCookies(cookies, options);
  if (!session) return null;
  if (session.mode === "demo" && !isDemoModeEnabled()) return null;
  return session;
}
