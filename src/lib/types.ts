/**
 * Shared types for the OpenBelfry sign-in protocol, sessions, and data exports.
 *
 * Field names mirror Belfry's wire formats:
 * - `/.well-known/belfry.json` (discovery document)
 * - `POST /connect/token` (token response)
 * - `GET /api/v1/me` (member and pass shape)
 */

export type AuthMode = "belfry" | "demo";

/** Hub-level role controlling wiki edit and room-management permissions. */
export type HubRole = "viewer" | "member" | "editor" | "host" | "admin";

/** How a hub user authenticated. */
export type AuthProvider =
  | "supabase_google"
  | "supabase_email"
  | "belfry_oidc"
  | "demo";

/** Persistent hub user record (mirrors Postgres `hub_users` / SQLite `hub_users`). */
export interface HubUser {
  id: string;
  email: string | null;
  name: string;
  avatarUrl: string | null;
  authProvider: string;
  role: HubRole;
  approved: boolean;
  lastSeenAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface BelfryConnectEndpoints {
  authorize: string;
  token: string;
  logout: string;
}

export interface BelfryApiEndpoints {
  base: string;
  me?: string;
  session?: string;
  email_code?: string;
  invites?: string;
  channel_invites?: string;
  cards?: string;
  follows?: string;
  apply?: string;
  [key: string]: unknown;
}

export interface BelfryRelays {
  community?: string;
  groups?: string;
  signer?: string[];
  [key: string]: unknown;
}

export interface BelfrySignIn {
  login?: string;
  connect?: BelfryConnectEndpoints | null;
  sessions?: Record<string, unknown>;
  [key: string]: unknown;
}

/** Discovery document served at https://<domain>/.well-known/belfry.json. */
export interface BelfryDiscovery {
  belfry?: string;
  name: string;
  domain: string;
  nip05_domain?: string;
  site?: string;
  api: BelfryApiEndpoints;
  relays?: BelfryRelays;
  sign_in?: BelfrySignIn;
  [key: string]: unknown;
}

/** Endpoints resolved from a discovery document, with protocol defaults applied. */
export interface BelfryEndpoints {
  authorize: string;
  token: string;
  logout: string;
  apiBase: string;
  me: string;
}

/** Response from POST https://belfry.<domain>/connect/token. */
export interface BelfryTokenResponse {
  bunker_url: string;
  token_type: string;
  pubkey: string;
  npub: string;
}

/** One pass row as returned by GET /api/v1/me. */
export interface BelfryPass {
  id: string | number;
  state: string;
  tier: string | null;
  date_start: string | null;
  date_end: string | null;
  payment: string | null;
  tokens: number;
}

/** Member/account shape returned by GET /api/v1/me (NIP-98 protected). */
export interface BelfryMe {
  pubkey: string;
  npub: string;
  member: boolean;
  steward: boolean;
  nip05: string | null;
  email: string | null;
  passes: BelfryPass[];
}

/** Normalized Nostr kind-0 profile metadata used for display and export. */
export interface BelfryProfile {
  name?: string | null;
  displayName?: string | null;
  about?: string | null;
  picture?: string | null;
  banner?: string | null;
  website?: string | null;
  nip05?: string | null;
  lud16?: string | null;
}

/** Data stored in the signed HttpOnly `belfry_session` cookie. */
export interface BelfrySession {
  v: 1;
  mode: AuthMode;
  pubkey: string;
  npub: string;
  /** NIP-46 bunker connection issued by Belfry. Never included in exports. */
  bunkerUrl?: string;
  nip05: string | null;
  member: boolean;
  steward: boolean;
  /** Optional explicit hub role (used by demo sessions and local dev identities). */
  hubRole?: HubRole;
  /** Which authentication provider produced this session. */
  authProvider?: AuthProvider;
  /** Whether an admin has approved this hub user's access. */
  approved?: boolean;
  /** Hub user id from the persistent user store. */
  userId?: string;
  /** Avatar URL resolved from the auth provider. */
  avatarUrl?: string | null;
  email: string | null;
  passes: BelfryPass[];
  profile: BelfryProfile;
  /** Compact snapshot of the discovery document captured at sign-in. */
  discovery: BelfryDiscovery;
  /** Issued-at and expiry times, in seconds since the Unix epoch. */
  iat: number;
  exp: number;
}

/** Session fields supplied by callers before sealing (timestamps are added). */
export type NewBelfrySession = Omit<BelfrySession, "v" | "iat" | "exp">;

/** OAuth transaction stored in the signed HttpOnly `belfry_oauth_tx` cookie. */
export interface OAuthTransaction {
  v: 1;
  state: string;
  codeVerifier: string;
  redirectUri: string;
  domain: string;
  iat: number;
  exp: number;
}

export type NewOAuthTransaction = Omit<OAuthTransaction, "v" | "iat" | "exp">;

export type ExportFormat = "csv" | "json";
export type ExportDataset = "passes" | "profile" | "all";

export type ExportRow = Record<string, unknown>;

export interface ExportField {
  key: string;
  label: string;
  hint?: string;
}

export interface ExportDatasetDefinition {
  value: ExportDataset;
  label: string;
  description: string;
  fields: ExportField[];
}

/** Error codes the Belfry authorization server may return or redirect with. */
export type BelfryErrorCode =
  | "login_required"
  | "access_denied"
  | "invalid_request"
  | "invalid_grant"
  | "app_not_approved"
  | "own_key"
  | "key_taken"
  | "signer"
  | (string & {});
