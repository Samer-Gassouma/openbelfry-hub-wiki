import type { Metadata } from "next";

import { MainPageClient } from "@/components/MainPageClient";
import { WikiShell } from "@/components/WikiShell";
import { listRooms, listWikiPages } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Home",
  description:
    "The shared community wiki for Commons Hub, Austria (4 July - 5 September 2027) — guides, spaces, equipment, activities, and house rules for Valley of the Commons.",
};

export default function HomePage() {
  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <MainPageClient rooms={rooms} pages={pages} />
    </WikiShell>
  );
}
