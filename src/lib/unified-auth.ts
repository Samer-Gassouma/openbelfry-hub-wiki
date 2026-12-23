import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import type { User } from "@supabase/supabase-js";

import { getActiveSession } from "./active-session";
import { fallbackBelfryDiscovery } from "./belfry-auth";
import { DEFAULT_BELFRY_DOMAIN, getBelfryDomain } from "./config";
import { isDevSession, isHubRole } from "./rbac";
import {
  createSupabaseServerClient,
  createSupabaseServerClientFromNextCookies,
  isSupabaseConfigured,
  requestCookieAdapter,
  type SupabaseCookieAdapter,
} from "./supabase/server";
import type { AuthProvider, BelfrySession, HubRole, HubUser } from "./types";
import {
  isAdminEmail,
  updateUserRoleAndApproval,
  upsertUserOnLogin,
} from "./users";

interface CookieReader {
  get(name: string): { value: string } | undefined;
}

function safeDiscovery() {
  try {
    return fallbackBelfryDiscovery(getBelfryDomain());
  } catch {
    return fallbackBelfryDiscovery(DEFAULT_BELFRY_DOMAIN);
  }
}

function providerFromSupabaseUser(user: User): AuthProvider {
  const rawProvider = (user.app_metadata as Record<string, unknown> | undefined)?.provider;
  return rawProvider === "google" ? "supabase_google" : "supabase_email";
}

function metadataString(user: User, ...keys: string[]): string | null {
  const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
  for (const key of keys) {
    const value = metadata[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function nameFromSupabaseUser(user: User): string {
  const explicit = metadataString(user, "full_name", "name", "display_name");
  if (explicit) return explicit;
  const email = user.email?.trim();
  if (email) return email.split("@")[0] || "Member";
  return "Member";
}

function avatarFromSupabaseUser(user: User): string | null {
  return metadataString(user, "avatar_url", "picture");
}

/** Builds an in-memory BelfrySession from a persisted hub user. */
export function sessionFromHubUser(
  user: HubUser,
  authProvider: AuthProvider,
  extra: { name?: string; pubkey?: string; avatarUrl?: string | null } = {},
): BelfrySession {
  const now = Math.floor(Date.now() / 1000);
  const name = extra.name?.trim() || user.name || "Member";
  return {
    v: 1,
    mode: "belfry",
    pubkey: extra.pubkey ?? user.id,
    npub: extra.pubkey ?? user.id,
    nip05: null,
    member: true,
    steward: user.role === "host" || user.role === "admin" || user.role === "editor",
    hubRole: user.role,
    authProvider,
    approved: user.approved,
    userId: user.id,
    avatarUrl: extra.avatarUrl ?? user.avatarUrl,
    email: user.email,
    passes: [],
    profile: {
      name,
      displayName: name,
      picture: extra.avatarUrl ?? user.avatarUrl,
    },
    discovery: safeDiscovery(),
    iat: now,
    exp: now + 8 * 60 * 60,
  };
}

async function resolveSupabaseUser(
  cookieAdapter: SupabaseCookieAdapter | null,
): Promise<User | null> {
  if (!isSupabaseConfigured()) return null;
  try {
    let supabase = cookieAdapter ? createSupabaseServerClient(cookieAdapter) : null;
    if (!supabase) supabase = await createSupabaseServerClientFromNextCookies();
    if (!supabase) return null;
    const { data, error } = await supabase.auth.getUser();
    if (error) return null;
    return data.user ?? null;
  } catch {
    return null;
  }
}

function adapterForRequest(request?: NextRequest): SupabaseCookieAdapter | null {
  if (!request) return null;
  return requestCookieAdapter(request);
}

/**
 * Resolves the current session across Supabase Auth and Belfry OIDC/demo:
 *   1. Supabase Auth (when configured) — upserts hub_users and returns session.
 *   2. Existing signed Belfry/demo cookie — upserts hub_users and returns session.
 *   3. null when unauthenticated.
 */
export async function getUnifiedSession(request?: NextRequest): Promise<BelfrySession | null> {
  // 1. Supabase Auth.
  if (isSupabaseConfigured()) {
    const user = await resolveSupabaseUser(adapterForRequest(request));
    if (user) {
      const authProvider = providerFromSupabaseUser(user);
      const name = nameFromSupabaseUser(user);
      const avatarUrl = avatarFromSupabaseUser(user);
      const dbUser = await upsertUserOnLogin({
        id: user.id,
        email: user.email ?? null,
        name,
        avatarUrl,
        authProvider,
      });
      return sessionFromHubUser(dbUser, authProvider, {
        name,
        pubkey: user.id,
        avatarUrl,
      });
    }
  }

  // 2. Belfry OIDC / demo cookie.
  let cookieReader: CookieReader | null = null;
  if (request) {
    cookieReader = request.cookies;
  } else {
    try {
      const cookieStore = await cookies();
      cookieReader = cookieStore;
    } catch {
      cookieReader = null;
    }
  }
  if (!cookieReader) return null;

  const session = getActiveSession(cookieReader);
  if (!session) return null;

  const authProvider: AuthProvider = session.mode === "demo" ? "demo" : "belfry_oidc";
  const devIdentity = isDevSession(session);
  const adminEmail = isAdminEmail(session.email);
  const requestedRole: HubRole | undefined =
    session.hubRole && isHubRole(session.hubRole) ? session.hubRole : undefined;
  const defaultRole: HubRole =
    devIdentity || adminEmail
      ? "admin"
      : requestedRole ??
        (authProvider === "demo"
          ? session.steward
            ? "host"
            : session.member
              ? "member"
              : "viewer"
          : session.steward
            ? "host"
            : "editor");

  const displayName =
    session.profile?.displayName?.trim() ||
    session.profile?.name?.trim() ||
    session.nip05 ||
    session.email ||
    session.npub.slice(0, 16);
  const avatarUrl = session.profile?.picture ?? null;

  let dbUser: HubUser;
  try {
    dbUser = await upsertUserOnLogin({
      id: session.pubkey,
      email: session.email,
      name: displayName,
      avatarUrl,
      authProvider,
      defaultRole,
    });
  } catch (error) {
    console.warn(
      "[auth] hub_users upsert failed, using session fallback:",
      error instanceof Error ? error.message : String(error),
    );
    const now = new Date().toISOString();
    dbUser = {
      id: session.pubkey,
      email: session.email,
      name: displayName,
      avatarUrl,
      authProvider,
      role: defaultRole,
      approved: devIdentity || requestedRole === "admin",
      lastSeenAt: now,
      createdAt: now,
      updatedAt: now,
    };
  }

  // Demo sessions are sandbox credentials: the role encoded in the signed
  // demo cookie (hubRole / steward / member) is authoritative. Belfry OIDC
  // sessions instead honor the persisted hub_users role so admin changes stick.
  let effectiveRole: HubRole = authProvider === "demo" ? defaultRole : dbUser.role;
  if (authProvider === "demo" && !devIdentity && dbUser.role !== defaultRole) {
    try {
      const updated = await updateUserRoleAndApproval(dbUser.id, { role: defaultRole });
      if (updated) dbUser = updated;
    } catch {
      // Keep the requested demo role in-memory even if the store update failed.
    }
  }
  if (devIdentity && (dbUser.role !== "admin" || !dbUser.approved)) {
    try {
      const promoted = await updateUserRoleAndApproval(dbUser.id, {
        role: "admin",
        approved: true,
      });
      if (promoted) dbUser = promoted;
      effectiveRole = "admin";
    } catch {
      // Keep the in-memory dev admin fallback even if the store update failed.
    }
  }

  return {
    ...session,
    hubRole: effectiveRole,
    approved: devIdentity ? true : dbUser.approved,
    userId: dbUser.id,
    avatarUrl: dbUser.avatarUrl ?? avatarUrl,
    authProvider,
  };
}
