import type { Metadata } from "next";

import { MainPageClient } from "@/components/MainPageClient";
import { WikiShell } from "@/components/WikiShell";
import { listRooms, listWikiPages } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Main Page",
  description:
    "Directory of community guides, spaces, equipment, activities, and house rules for Hack the Hub.",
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
