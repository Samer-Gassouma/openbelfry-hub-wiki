import { NextRequest, NextResponse } from "next/server";

import { sanitizeErrorCode } from "@/lib/auth-errors";
import {
  BelfryAuthError,
  compactDiscovery,
  discoverBelfry,
  exchangeAuthorizationCode,
} from "@/lib/belfry-auth";
import {
  getBelfryApiUrlOverride,
  getBelfryOriginOverride,
  getClientId,
  isSecureAppUrl,
} from "@/lib/config";
import {
  OAUTH_TX_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  clearCookieOptions,
  safeEqualString,
  sealSession,
  sessionCookieOptions,
  unsealOAuthTransaction,
} from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/callback?code=...&state=...
 *
 * Validates the state against the signed transaction cookie, exchanges the code
 * for a bunker connection at /connect/token, sets the signed HttpOnly session
 * cookie, and sends the browser to /dashboard.
 */
export async function GET(request: NextRequest) {
  const secure = isSecureAppUrl();
  const params = request.nextUrl.searchParams;

  const clearTransaction = (response: NextResponse): NextResponse => {
    response.cookies.set(OAUTH_TX_COOKIE_NAME, "", clearCookieOptions(secure));
    response.headers.set("Cache-Control", "no-store");
    return response;
  };

  const fail = (code: string): NextResponse => {
    const url = new URL("/", request.nextUrl.origin);
    url.searchParams.set("error", code);
    return clearTransaction(NextResponse.redirect(url, 303));
  };

  // Belfry may return ?error=login_required (or another code) instead of ?code=.
  const returnedError = params.get("error");
  if (returnedError !== null) {
    return fail(sanitizeErrorCode(returnedError) ?? "access_denied");
  }

  const transaction = unsealOAuthTransaction(
    request.cookies.get(OAUTH_TX_COOKIE_NAME)?.value,
  );
  if (!transaction) {
    return fail("missing_transaction");
  }

  const code = params.get("code")?.trim() ?? "";
  const state = params.get("state")?.trim() ?? "";
  if (!code || !state) {
    return fail("invalid_request");
  }
  if (!safeEqualString(state, transaction.state)) {
    return fail("invalid_state");
  }

  let discovery;
  try {
    discovery = await discoverBelfry(transaction.domain, {
      origin: getBelfryOriginOverride(),
    });
  } catch {
    return fail("config_error");
  }

  let token;
  try {
    token = await exchangeAuthorizationCode(discovery, {
      code,
      clientId: getClientId(),
      redirectUri: transaction.redirectUri,
      codeVerifier: transaction.codeVerifier,
    });
  } catch (error) {
    const code =
      error instanceof BelfryAuthError
        ? (sanitizeErrorCode(error.code) ?? "token_exchange_failed")
        : "token_exchange_failed";
    return fail(code);
  }

  let sealedSession: string;
  try {
    sealedSession = sealSession({
      mode: "belfry",
      pubkey: token.pubkey,
      npub: token.npub,
      bunkerUrl: token.bunker_url,
      nip05: null,
      member: false,
      steward: false,
      email: null,
      passes: [],
      profile: {},
      discovery: compactDiscovery(discovery, {
        apiBaseOverride: getBelfryApiUrlOverride(),
      }),
    });
  } catch {
    return fail("config_error");
  }

  const response = clearTransaction(
    NextResponse.redirect(new URL("/dashboard", request.nextUrl.origin), 303),
  );
  response.cookies.set(
    SESSION_COOKIE_NAME,
    sealedSession,
    sessionCookieOptions(secure),
  );
  return response;
}
