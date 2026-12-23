import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  readJsonObject,
} from "@/lib/api-helpers";
import { flushPgWrites } from "@/lib/pg";
import { isHubRole, type HubRole } from "@/lib/rbac";
import { getUserById, updateUserRoleAndApproval } from "@/lib/users";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const ASSIGNABLE_ROLES: readonly HubRole[] = ["admin", "editor", "member"] as const;

function isAssignableRole(value: unknown): value is HubRole {
  return typeof value === "string" && (ASSIGNABLE_ROLES as readonly string[]).includes(value);
}

/** PATCH /api/admin/users/[id] — update a user's role and/or approval (admin only). */
export async function PATCH(request: NextRequest, context: RouteContext) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canManageUsers) {
    return errorJson(403, "forbidden", "Only admins can manage hub users.");
  }

  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }

  const patch: { role?: HubRole; approved?: boolean } = {};
  if (body.role !== undefined) {
    if (!isAssignableRole(body.role)) {
      return errorJson(
        400,
        "invalid_role",
        'role must be one of: "admin", "editor", or "member".',
      );
    }
    if (!isHubRole(body.role)) {
      return errorJson(400, "invalid_role", "Invalid role.");
    }
    patch.role = body.role;
  }
  if (body.approved !== undefined) {
    if (typeof body.approved !== "boolean") {
      return errorJson(400, "invalid_approved", "approved must be a boolean.");
    }
    patch.approved = body.approved;
  }

  if (patch.role === undefined && patch.approved === undefined) {
    return errorJson(400, "no_fields", "Provide role and/or approved.");
  }

  const { id } = await context.params;
  const target = await getUserById(id);
  if (!target) {
    return errorJson(404, "not_found", `User "${id}" was not found.`);
  }

  const selfIds = new Set<string>();
  if (auth.session.userId) selfIds.add(auth.session.userId);
  if (auth.session.pubkey) selfIds.add(auth.session.pubkey);
  if (auth.session.email && target.email) {
    if (auth.session.email.trim().toLowerCase() === target.email.trim().toLowerCase()) {
      selfIds.add(target.id);
    }
  }
  const isSelf = selfIds.has(target.id) || selfIds.has(id);
  if (isSelf && patch.role !== undefined && patch.role !== "admin") {
    return errorJson(
      400,
      "cannot_demote_self",
      "Admins cannot demote their own account out of admin.",
    );
  }
  if (isSelf && patch.approved === false) {
    return errorJson(
      400,
      "cannot_revoke_self",
      "Admins cannot revoke their own approval.",
    );
  }

  const updated = await updateUserRoleAndApproval(id, patch);
  if (!updated) {
    return errorJson(404, "not_found", `User "${id}" was not found.`);
  }
  await flushPgWrites();
  return NextResponse.json({ user: updated }, { status: 200, headers: NO_STORE });
}
