const ERROR_MESSAGES: Record<string, string> = {
  login_required: "Sign in with Belfry to open your dashboard.",
  access_denied: "Sign-in was cancelled before it finished. Try again when you are ready.",
  invalid_request:
    "Belfry rejected the sign-in request. Check NEXT_PUBLIC_APP_URL, BELFRY_CLIENT_ID, and restart the app.",
  invalid_state:
    "The sign-in response did not match this browser session. Start the sign-in again.",
  missing_transaction:
    "The sign-in attempt expired or its cookie was blocked. Start again and keep cookies enabled for this site.",
  session_expired: "Your session expired. Sign in again to continue.",
  app_not_approved:
    "This app is waiting for admin approval. Sign in once to send a request, then ask a Belfry admin to approve it at belfry.<domain>/apps.",
  invalid_grant:
    "The authorization code was rejected or already used. Start the sign-in again.",
  invalid_response: "Belfry returned an unexpected response. Try again in a moment.",
  own_key: "This account uses its own signing key, which cannot open a Belfry signer session.",
  key_taken: "That signer connection is already bound to another client key. Start the sign-in again.",
  signer: "Belfry's signer is temporarily unavailable. Try again in a moment.",
  network_error: "Could not reach Belfry. Check your connection and the configured domain, then try again.",
  token_exchange_failed: "Belfry could not complete the token exchange. Try signing in again.",
  config_error:
    "The app is not configured correctly. Set NEXT_PUBLIC_APP_URL and a strong SESSION_SECRET, then restart.",
  demo_disabled: "Demo mode is disabled for this deployment.",
};

/** Keeps error query parameters to a short, safe slug. */
export function sanitizeErrorCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toLowerCase();
  return /^[a-z0-9_]{1,64}$/.test(code) ? code : null;
}

/** Maps an error code to a user-facing message without echoing untrusted text. */
export function getAuthErrorMessage(
  code: string | null | undefined,
  domain?: string,
): string | null {
  if (!code) return null;
  const message =
    ERROR_MESSAGES[code] ??
    "Sign-in could not be completed. Please try again, or use the demo session while you investigate.";
  return domain ? message.replaceAll("<domain>", domain) : message;
}
