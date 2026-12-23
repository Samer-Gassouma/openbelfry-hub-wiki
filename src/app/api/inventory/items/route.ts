import { NextRequest, NextResponse } from "next/server";

import {
  errorJson,
  getUnifiedRequestAuth,
  NO_STORE,
  pickField,
  readJsonObject,
  toFiniteNumber,
  toTrimmedString,
  VIEW_ONLY_MESSAGE,
} from "@/lib/api-helpers";
import {
  createInventoryItem,
  isInventoryStatus,
  listInventoryCategories,
  listInventoryItems,
  type InventoryItemInput,
  type InventoryStatus,
} from "@/lib/inventory";
import { ensurePgHydrated, flushPgWrites } from "@/lib/pg";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function nullableString(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (value === undefined) return undefined;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || null;
}

/** GET /api/inventory/items — list inventory items (public), with ?q= and ?categoryId=. */
export async function GET(request: NextRequest) {
  await ensurePgHydrated();
  const q = request.nextUrl.searchParams.get("q")?.trim() || undefined;
  const categoryId = request.nextUrl.searchParams.get("categoryId")?.trim() || undefined;
  return NextResponse.json(
    { items: listInventoryItems({ q, categoryId }) },
    { status: 200, headers: NO_STORE },
  );
}

/** POST /api/inventory/items — create an inventory item (editor/host/admin). */
export async function POST(request: NextRequest) {
  const auth = await getUnifiedRequestAuth(request);
  if (!auth.session) {
    return errorJson(401, "unauthenticated", "Sign in with Belfry to continue.");
  }
  if (!auth.canEdit) {
    return errorJson(403, "forbidden", VIEW_ONLY_MESSAGE);
  }
  await ensurePgHydrated();

  const body = await readJsonObject(request);
  if (!body) {
    return errorJson(400, "invalid_body", "Expected a JSON object.");
  }

  const name = toTrimmedString(body.name)?.trim();
  if (!name) {
    return errorJson(400, "invalid_name", "Item name is required.");
  }

  const categoryRaw = pickField(body, "categoryId", "category_id");
  const categoryRef = typeof categoryRaw === "string" ? categoryRaw.trim() : "";
  if (!categoryRef) {
    return errorJson(400, "invalid_category", "categoryId is required.");
  }
  const categories = listInventoryCategories();
  const category = categories.find(
    (entry) => entry.id === categoryRef || entry.slug === categoryRef,
  );
  if (!category) {
    return errorJson(400, "invalid_category", `Inventory category "${categoryRef}" was not found.`);
  }

  let status: InventoryStatus | undefined;
  const statusRaw = pickField(body, "status");
  if (statusRaw !== undefined) {
    if (!isInventoryStatus(statusRaw)) {
      return errorJson(
        400,
        "invalid_status",
        'Status must be "available", "in_use", or "maintenance".',
      );
    }
    status = statusRaw;
  }

  let quantity: number | undefined;
  const quantityRaw = pickField(body, "quantity");
  if (quantityRaw !== undefined) {
    const parsed = toFiniteNumber(quantityRaw);
    if (parsed === undefined || !Number.isInteger(parsed) || parsed < 0) {
      return errorJson(400, "invalid_quantity", "Quantity must be a whole number of zero or more.");
    }
    quantity = parsed;
  }

  let slotOrder: number | undefined;
  const slotOrderRaw = pickField(body, "slotOrder", "slot_order");
  if (slotOrderRaw !== undefined) {
    const parsed = toFiniteNumber(slotOrderRaw);
    if (parsed !== undefined) slotOrder = parsed;
  }

  const input: InventoryItemInput = {
    id: toTrimmedString(body.id)?.trim() || undefined,
    categoryId: category.id,
    roomId: nullableString(pickField(body, "roomId", "room_id")),
    name,
    icon: toTrimmedString(body.icon)?.trim() || undefined,
    imageUrl: nullableString(pickField(body, "imageUrl", "image_url")),
    shelfLabel: toTrimmedString(pickField(body, "shelfLabel", "shelf_label")) ?? "",
    slotOrder,
    quantity,
    status,
    accessRole: toTrimmedString(pickField(body, "accessRole", "access_role")) ?? undefined,
    prerequisites: toTrimmedString(body.prerequisites) ?? "",
    setupNotes: toTrimmedString(pickField(body, "setupNotes", "setup_notes")) ?? "",
    linkedPostSlug: nullableString(pickField(body, "linkedPostSlug", "linked_post_slug")),
    description: toTrimmedString(body.description) ?? "",
  };

  const item = createInventoryItem(input);
  await flushPgWrites();
  return NextResponse.json({ item }, { status: 201, headers: NO_STORE });
}
