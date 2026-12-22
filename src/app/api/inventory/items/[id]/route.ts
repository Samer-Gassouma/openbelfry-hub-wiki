import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getRequestAuth,
  NO_STORE,
  pickField,
  readJsonObject,
  toFiniteNumber,
  toTrimmedString,
} from "@/lib/api-helpers";
import {
  deleteInventoryItem,
  getInventoryItemById,
  isInventoryStatus,
  listInventoryCategories,
  updateInventoryItem,
  type InventoryItemPatch,
} from "@/lib/inventory";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

function nullableString(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (value === undefined) return undefined;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || null;
}

/** GET /api/inventory/items/[id] — read one inventory item (public). */
export async function GET(_request: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  const item = getInventoryItemById(id);
  if (!item) {
    return errorJson(404, "not_found", `Inventory item "${id}" was not found.`);
  }
  return NextResponse.json({ item }, { status: 200, headers: NO_STORE });
}

/**
 * PATCH /api/inventory/items/[id] — hosts/admins can edit any field; any
 * signed-in visitor may update ONLY the item's `status` field.
 */
export async function PATCH(request: NextRequest, context: RouteContext) {
  const auth = getRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }

  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }

  const { id } = await context.params;

  if (!auth.canManageRooms) {
    const nonStatusKeys = Object.keys(body).filter((key) => key !== "status");
    if (nonStatusKeys.length > 0) {
      return errorJson(
        403,
        "forbidden",
        "Members can only update an item's status; ask a host or admin to edit other fields.",
      );
    }
    if (!isInventoryStatus(body.status)) {
      return errorJson(
        400,
        "invalid_status",
        'Status must be "available", "in_use", or "maintenance".',
      );
    }
    const updated = updateInventoryItem(id, { status: body.status });
    if (!updated) {
      return errorJson(404, "not_found", `Inventory item "${id}" was not found.`);
    }
    return NextResponse.json({ item: updated }, { status: 200, headers: NO_STORE });
  }

  const patch: InventoryItemPatch = {};

  const categoryRaw = pickField(body, "categoryId", "category_id");
  if (categoryRaw !== undefined) {
    const categoryRef = typeof categoryRaw === "string" ? categoryRaw.trim() : "";
    const category = listInventoryCategories().find(
      (entry) => entry.id === categoryRef || entry.slug === categoryRef,
    );
    if (!category) {
      return errorJson(
        400,
        "invalid_category",
        `Inventory category "${categoryRef}" was not found.`,
      );
    }
    patch.categoryId = category.id;
  }

  const name = toTrimmedString(body.name);
  if (name !== undefined) {
    if (!name.trim()) {
      return errorJson(400, "invalid_name", "Item name cannot be empty.");
    }
    patch.name = name.trim();
  }

  const icon = toTrimmedString(body.icon)?.trim();
  if (icon) patch.icon = icon;

  const roomId = nullableString(pickField(body, "roomId", "room_id"));
  if (roomId !== undefined) patch.roomId = roomId;

  const imageUrl = nullableString(pickField(body, "imageUrl", "image_url"));
  if (imageUrl !== undefined) patch.imageUrl = imageUrl;

  const shelfLabel = toTrimmedString(pickField(body, "shelfLabel", "shelf_label"));
  if (shelfLabel !== undefined) patch.shelfLabel = shelfLabel;

  const linkedPostSlug = nullableString(pickField(body, "linkedPostSlug", "linked_post_slug"));
  if (linkedPostSlug !== undefined) patch.linkedPostSlug = linkedPostSlug;

  const prerequisites = toTrimmedString(body.prerequisites);
  if (prerequisites !== undefined) patch.prerequisites = prerequisites;

  const setupNotes = toTrimmedString(pickField(body, "setupNotes", "setup_notes"));
  if (setupNotes !== undefined) patch.setupNotes = setupNotes;

  const accessRole = toTrimmedString(pickField(body, "accessRole", "access_role"));
  if (accessRole !== undefined && accessRole.trim()) patch.accessRole = accessRole.trim();

  const description = toTrimmedString(body.description);
  if (description !== undefined) patch.description = description;

  const statusRaw = pickField(body, "status");
  if (statusRaw !== undefined) {
    if (!isInventoryStatus(statusRaw)) {
      return errorJson(
        400,
        "invalid_status",
        'Status must be "available", "in_use", or "maintenance".',
      );
    }
    patch.status = statusRaw;
  }

  const quantityRaw = pickField(body, "quantity");
  if (quantityRaw !== undefined) {
    const parsed = toFiniteNumber(quantityRaw);
    if (parsed === undefined || !Number.isInteger(parsed) || parsed < 0) {
      return errorJson(400, "invalid_quantity", "Quantity must be a whole number of zero or more.");
    }
    patch.quantity = parsed;
  }

  const slotOrderRaw = pickField(body, "slotOrder", "slot_order");
  if (slotOrderRaw !== undefined) {
    const parsed = toFiniteNumber(slotOrderRaw);
    if (parsed !== undefined) patch.slotOrder = parsed;
  }

  if (Object.keys(patch).length === 0) {
    return errorJson(400, "no_fields", "No updatable item fields were provided.");
  }

  const item = updateInventoryItem(id, patch);
  if (!item) {
    return errorJson(404, "not_found", `Inventory item "${id}" was not found.`);
  }
  return NextResponse.json({ item }, { status: 200, headers: NO_STORE });
}

/** DELETE /api/inventory/items/[id] — delete an inventory item (host/admin only). */
export async function DELETE(request: NextRequest, context: RouteContext) {
  const auth = getRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canManageRooms) {
    return errorJson(403, "forbidden", "Only hosts and admins can manage inventory.");
  }

  const { id } = await context.params;
  const deleted = deleteInventoryItem(id);
  if (!deleted) {
    return errorJson(404, "not_found", `Inventory item "${id}" was not found.`);
  }
  return NextResponse.json({ deleted: true, id }, { status: 200, headers: NO_STORE });
}
