import { NextRequest, NextResponse } from "next/server";

import {
  buildAuthorizeUrl,
  discoverBelfry,
  generateCodeChallenge,
  generateCodeVerifier,
  generateState,
} from "@/lib/belfry-auth";
import {
  getBelfryDomain,
  getBelfryOriginOverride,
  getCallbackUrl,
  getClientId,
  isSecureAppUrl,
} from "@/lib/config";
import {
  OAUTH_TX_COOKIE_NAME,
  oauthTransactionCookieOptions,
  sealOAuthTransaction,
} from "@/lib/session";

export const dynamic = "force-dynamic";

function failureRedirect(request: NextRequest, code: string): NextResponse {
  const url = new URL("/", request.nextUrl.origin);
  url.searchParams.set("error", code);
  const response = NextResponse.redirect(url, 302);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/**
 * GET /api/auth/login
 *
 * Starts OAuth 2.0 Authorization Code + PKCE (S256):
 * 1. discover authorize/token/logout endpoints from /.well-known/belfry.json
 * 2. generate code_verifier, S256 code_challenge, and state
 * 3. store state + verifier in a signed, short-lived HttpOnly cookie
 * 4. redirect to https://belfry.<domain>/connect/authorize
 */
export async function GET(request: NextRequest) {
  let domain: string;
  let callbackUrl: string;
  let clientId: string;
  let secure: boolean;

  try {
    domain = getBelfryDomain();
    callbackUrl = getCallbackUrl();
    clientId = getClientId();
    secure = isSecureAppUrl();
  } catch {
    return failureRedirect(request, "config_error");
  }

  // Discovery failures fall back to the protocol defaults and do not block sign-in.
  const discovery = await discoverBelfry(domain, { origin: getBelfryOriginOverride() });

  const state = generateState();
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = generateCodeChallenge(codeVerifier);

  let authorizeUrl: string;
  let transactionToken: string;
  try {
    authorizeUrl = buildAuthorizeUrl(discovery, {
      clientId,
      redirectUri: callbackUrl,
      state,
      codeChallenge,
    });
    transactionToken = sealOAuthTransaction({
      state,
      codeVerifier,
      redirectUri: callbackUrl,
      domain,
    });
  } catch {
    return failureRedirect(request, "config_error");
  }

  const response = NextResponse.redirect(authorizeUrl, 302);
  response.cookies.set(
    OAUTH_TX_COOKIE_NAME,
    transactionToken,
    oauthTransactionCookieOptions(secure),
  );
  response.headers.set("Cache-Control", "no-store");
  return response;
}
