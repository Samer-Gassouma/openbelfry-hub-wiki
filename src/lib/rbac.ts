import type { BelfrySession, HubRole } from "./types";

export type { HubRole };

export const HUB_ROLES: readonly HubRole[] = ["viewer", "member", "host", "admin"] as const;

/** Identity used by local OpenBelfry / demo development environments. */
export const DEV_IDENTITY = "dev@belfry.local";

export function isHubRole(value: unknown): value is HubRole {
  return typeof value === "string" && (HUB_ROLES as readonly string[]).includes(value);
}

function isDevIdentity(session: BelfrySession): boolean {
  const candidates = [session.email, session.nip05, session.profile?.nip05, session.profile?.name];
  return candidates.some(
    (value) => typeof value === "string" && value.trim().toLowerCase() === DEV_IDENTITY,
  );
}

/**
 * Resolves the effective hub role for a session.
 * Mapping order:
 *   1. dev@belfry.local -> admin
 *   2. explicit session.hubRole
 *   3. Belfry steward -> host
 *   4. Belfry member -> member
 *   5. otherwise viewer (also for unauthenticated sessions)
 */
export function getSessionRole(session: BelfrySession | null | undefined): HubRole {
  if (!session) return "viewer";
  if (isDevIdentity(session)) return "admin";
  if (session.hubRole && isHubRole(session.hubRole)) return session.hubRole;
  if (session.steward) return "host";
  if (session.member) return "member";
  return "viewer";
}

/** Members, hosts, and admins may create and edit wiki pages. */
export function canEditWiki(role: HubRole): boolean {
  return role === "member" || role === "host" || role === "admin";
}

/** Hosts and admins may create and update rooms / spatial map metadata. */
export function canManageRooms(role: HubRole): boolean {
  return role === "host" || role === "admin";
}

const ROLE_RANK: Record<HubRole, number> = {
  viewer: 0,
  member: 1,
  host: 2,
  admin: 3,
};

/** True when the given hub role meets or exceeds a page's required role. */
export function canAccessRole(role: HubRole, requiredRole: HubRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[requiredRole];
}
