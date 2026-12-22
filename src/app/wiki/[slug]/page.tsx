import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { WikiArticleClient } from "@/components/WikiArticleClient";
import { WikiShell } from "@/components/WikiShell";
import { getRoom, getWikiPageBySlug, listRooms, listWikiPages } from "@/lib/db";

export const dynamic = "force-dynamic";

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const page = getWikiPageBySlug(slug);
  if (!page) return { title: "Page not found" };
  return {
    title: page.title,
    description: page.summary,
  };
}

export default async function WikiDetailPage({ params }: { params: Params }) {
  const { slug } = await params;
  const page = getWikiPageBySlug(slug);
  if (!page) notFound();

  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });
  const room = page.roomId ? getRoom(page.roomId) : null;

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <WikiArticleClient page={page} room={room} />
    </WikiShell>
  );
}
