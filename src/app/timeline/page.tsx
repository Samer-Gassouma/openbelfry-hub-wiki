import type { Metadata } from "next";

import { EventsTimelineClient } from "@/components/EventsTimelineClient";
import { WikiShell } from "@/components/WikiShell";
import { listRooms, listWikiPages } from "@/lib/db";
import { ensurePgHydrated } from "@/lib/pg";
import { getTimelineEvents } from "@/lib/timeline";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Events Timeline",
  description:
    "Past and upcoming Valley of the Commons gatherings, workshops, and residencies at Commons Hub, Austria.",
};

export default async function TimelinePage() {
  await ensurePgHydrated();
  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });
  const timeline = await getTimelineEvents();

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <EventsTimelineClient
        initialEvents={timeline.events}
        liveCount={timeline.liveCount}
        updatedAt={timeline.updatedAt}
      />
    </WikiShell>
  );
}
