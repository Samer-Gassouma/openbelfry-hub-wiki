import type { Metadata } from "next";

import { InventoryShelfClient } from "@/components/InventoryShelfClient";
import { WikiShell } from "@/components/WikiShell";
import { listRooms, listWikiPages } from "@/lib/db";
import { listInventory } from "@/lib/inventory";
import { ensurePgHydrated } from "@/lib/pg";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Inventory",
  description:
    "Browse tools, supplies, and shared equipment on the Valley of the Commons shelves at Commons Hub, Austria.",
};

export default async function InventoryPage() {
  await ensurePgHydrated();
  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });
  const { categories, items } = listInventory();

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <InventoryShelfClient
        initialCategories={categories}
        initialItems={items}
        rooms={rooms}
      />
    </WikiShell>
  );
}
