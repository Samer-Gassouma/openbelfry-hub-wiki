import type { Metadata } from "next";

import { WikiEditorClient } from "@/components/WikiEditorClient";
import { WikiShell } from "@/components/WikiShell";
import { listRooms, listWikiPages } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "New page",
  description: "Create a new page for the Hack the Hub community wiki.",
};

export default function CreatePage() {
  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <WikiEditorClient mode="create" rooms={rooms} />
    </WikiShell>
  );
}
