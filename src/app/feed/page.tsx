import type { Metadata } from "next";

import { FeedClient } from "@/components/FeedClient";
import { WikiShell } from "@/components/WikiShell";
import { listRooms, listWikiPages } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Blogs & Threads",
  description:
    "Community recaps, project notes, and walk-and-talk threads attached to Hack the Hub wiki pages.",
};

export default function FeedPage() {
  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });
  const entries = pages.filter(
    (page) => page.entryType === "blog" || page.entryType === "thread",
  );

  const parentTitles: Record<string, string> = {};
  for (const page of pages) {
    parentTitles[page.slug] = page.title;
  }

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <FeedClient entries={entries} parentTitles={parentTitles} />
    </WikiShell>
  );
}
