import type { Metadata } from "next";

import { MainPageClient } from "@/components/MainPageClient";
import { WikiShell } from "@/components/WikiShell";
import { listRooms, listWikiPages } from "@/lib/db";
import { ensurePgHydrated } from "@/lib/pg";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Home",
  description:
    "The shared community wiki for Commons Hub, Austria (4 July - 5 September 2027) — guides, spaces, equipment, activities, and house rules for Valley of the Commons.",
};

export default async function HomePage() {
  await ensurePgHydrated();
  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <MainPageClient rooms={rooms} pages={pages} />
    </WikiShell>
  );
}
