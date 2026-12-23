import type { BelfrySession, HubRole } from "./types";

export type { HubRole };

export const HUB_ROLES: readonly HubRole[] = [
  "viewer",
  "member",
  "editor",
  "host",
  "admin",
] as const;

/** Identity used by local OpenBelfry / demo development environments. */
export const DEV_IDENTITY = "dev@belfry.local";

export const ROLE_RANK: Record<HubRole, number> = {
  viewer: 0,
  member: 1,
  editor: 2,
  host: 3,
  admin: 4,
};

export function isHubRole(value: unknown): value is HubRole {
  return typeof value === "string" && (HUB_ROLES as readonly string[]).includes(value);
}

/** True when session belongs to the local dev identity (admin in demo/dev mode). */
export function isDevSession(session: BelfrySession | null | undefined): boolean {
  if (!session) return false;
  const candidates = [
    session.email,
    session.nip05,
    session.profile?.nip05,
    session.profile?.name,
  ];
  return candidates.some(
    (value) => typeof value === "string" && value.trim().toLowerCase() === DEV_IDENTITY,
  );
}

/** True when the given email/identity string is the local dev identity. */
export function isDevIdentityValue(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === DEV_IDENTITY;
}

/**
 * Resolves the effective hub role for a session.
 * Mapping order:
 *   1. dev@belfry.local -> admin
 *   2. explicit session.hubRole
 *   3. Belfry steward -> host
 *   4. Belfry member -> member (view-only)
 *   5. otherwise viewer (also for unauthenticated sessions)
 */
export function getSessionRole(session: BelfrySession | null | undefined): HubRole {
  if (!session) return "viewer";
  if (isDevSession(session)) return "admin";
  if (session.hubRole && isHubRole(session.hubRole)) return session.hubRole;
  if (session.steward) return "host";
  if (session.member) return "member";
  return "viewer";
}

/**
 * Editors, hosts, and admins may create and edit wiki pages / posts.
 * Members are view-only.
 */
export function canEditWiki(role: HubRole): boolean {
  return role === "editor" || role === "host" || role === "admin";
}

/** Editors, hosts, and admins may create and update rooms / spatial map metadata. */
export function canManageRooms(role: HubRole): boolean {
  return role === "editor" || role === "host" || role === "admin";
}

/** Only admins may manage hub users (roles and approval). */
export function canManageUsers(role: HubRole): boolean {
  return role === "admin";
}

/** True when the given hub role meets or exceeds a page's required role. */
export function canAccessRole(role: HubRole, requiredRole: HubRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[requiredRole];
}
