import type { Metadata } from "next";

import { RoomsManagerClient } from "@/components/RoomsManagerClient";
import { WikiShell } from "@/components/WikiShell";
import { listRooms, listWikiPages } from "@/lib/db";
import { ensurePgHydrated } from "@/lib/pg";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Spaces",
  description: "Rooms and outdoor zones across Valley of the Commons at Commons Hub, Austria.",
};

export default async function RoomsPage() {
  await ensurePgHydrated();
  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <RoomsManagerClient initialRooms={rooms} pages={pages} />
    </WikiShell>
  );
}
