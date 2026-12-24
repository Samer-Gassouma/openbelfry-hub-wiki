import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { WikiArticleClient } from "@/components/WikiArticleClient";
import { WikiShell } from "@/components/WikiShell";
import {
  getRoom,
  getWikiPageBySlug,
  listRooms,
  listThreadsByParentSlug,
  listWikiPages,
} from "@/lib/db";
import { ensurePgHydrated } from "@/lib/pg";
import { findRelatedPages } from "@/lib/related";
import { buildRelatedPages } from "@/lib/relatedPages";

export const dynamic = "force-dynamic";

type Params = Promise<{ slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  await ensurePgHydrated();
  const { slug } = await params;
  const page = getWikiPageBySlug(slug);
  if (!page) return { title: "Page not found" };
  return {
    title: page.title,
    description: page.summary,
  };
}

export default async function WikiDetailPage({ params }: { params: Params }) {
  await ensurePgHydrated();
  const { slug } = await params;
  const page = getWikiPageBySlug(slug);
  if (!page) notFound();

  const rooms = listRooms();
  const pages = listWikiPages({ status: "published" });
  const room = page.roomId ? getRoom(page.roomId) : null;
  const threads = listThreadsByParentSlug(page.slug);
  const parentPage = page.parentSlug ? getWikiPageBySlug(page.parentSlug) : null;

  const relatedPages = await buildRelatedPages(page, {
    getPageBySlug: getWikiPageBySlug,
    listPages: () => listWikiPages(),
    findRelated: findRelatedPages,
  });

  return (
    <WikiShell rooms={rooms} pages={pages}>
      <WikiArticleClient
        page={page}
        room={room}
        threads={threads}
        relatedPages={relatedPages}
        parentPage={parentPage}
      />
    </WikiShell>
  );
}
