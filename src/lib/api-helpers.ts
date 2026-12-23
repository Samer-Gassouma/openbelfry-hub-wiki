import { NextRequest, NextResponse } from "next/server";

import { getActiveSession } from "./active-session";
import {
  canEditWiki,
  canManageRooms,
  canManageUsers,
  getSessionRole,
  isHubRole,
  type HubRole,
} from "./rbac";
import type { BelfrySession } from "./types";
import { getUnifiedSession } from "./unified-auth";

export const NO_STORE = { "Cache-Control": "no-store" };

export const VIEW_ONLY_MESSAGE =
  "View-only access. An admin must grant editor permissions.";

export function errorJson(status: number, error: string, message: string): NextResponse {
  return NextResponse.json({ error, message }, { status, headers: NO_STORE });
}

export interface RequestAuth {
  session: BelfrySession | null;
  role: HubRole;
  canEdit: boolean;
  canManageRooms: boolean;
  canManageUsers: boolean;
}

/** Synchronous cookie-only auth (kept for backwards compatibility). */
export function getRequestAuth(request: NextRequest): RequestAuth {
  const session = getActiveSession(request.cookies);
  const role = getSessionRole(session);
  return {
    session,
    role,
    canEdit: Boolean(session) && canEditWiki(role),
    canManageRooms: Boolean(session) && canManageRooms(role),
    canManageUsers: Boolean(session) && canManageUsers(role),
  };
}

/** Dual-auth (Supabase Auth + Belfry OIDC/demo) request authentication. */
export async function getUnifiedRequestAuth(request: NextRequest): Promise<RequestAuth> {
  const session = await getUnifiedSession(request);
  const role = getSessionRole(session);
  return {
    session,
    role,
    canEdit: Boolean(session) && canEditWiki(role),
    canManageRooms: Boolean(session) && canManageRooms(role),
    canManageUsers: Boolean(session) && canManageUsers(role),
  };
}

export async function readJsonObject(
  request: Request,
): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    if (body !== null && typeof body === "object" && !Array.isArray(body)) {
      return body as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

/** Returns the first property present under any of the given aliases. */
export function pickField(
  body: Record<string, unknown>,
  ...keys: string[]
): unknown {
  for (const key of keys) {
    if (body[key] !== undefined) return body[key];
  }
  return undefined;
}

export function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

export function toNullableNumber(value: unknown): number | null | undefined {
  if (value === null) return null;
  if (value === undefined) return undefined;
  return toFiniteNumber(value);
}

export function toTrimmedString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function parseRequiredRole(value: unknown): HubRole | undefined {
  return isHubRole(value) ? value : undefined;
}

export function toStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.map((item) =>
    typeof item === "string" ? item : typeof item === "object" ? JSON.stringify(item) : String(item),
  );
}

export function slugify(input: string): string {
  const slug = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug || "untitled";
}
