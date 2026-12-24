import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { DashboardClient } from "@/components/DashboardClient";
import { WikiShell } from "@/components/WikiShell";
import { getActiveSession } from "@/lib/active-session";
import { listRooms, listWikiPages } from "@/lib/db";
import { ensurePgHydrated } from "@/lib/pg";
import { SESSION_COOKIE_NAME } from "@/lib/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Account",
  description: "Your Belfry identity, passes, signer status, and one-click data export.",
};

export default async function DashboardPage() {
  const cookieStore = await cookies();
  const hasSessionCookie = Boolean(cookieStore.get(SESSION_COOKIE_NAME)?.value);
  const session = getActiveSession(cookieStore);

  if (!session) {
    redirect(hasSessionCookie ? "/?error=session_expired" : "/?error=login_required");
  }

  await ensurePgHydrated();
  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <DashboardClient session={session} />
    </WikiShell>
  );
}
